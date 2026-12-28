import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, MeetingDetail } from '../../src/engine'
import type { FakeDiarization } from '../support/engine'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'
import {
  importReady,
  startWithFakeModels,
  transcriptAnswer,
  type FakeInferenceAnswer,
  type FakeModelsTestEngine,
  type FakeWhisperBehavior
} from '../support/fake-whisper'
import { appendBothInFrames, tone } from '../support/pcm'

const engines: FakeModelsTestEngine[] = []
let sharedDataDir: string | undefined
afterEach(async () => {
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
  if (sharedDataDir) await rm(sharedDataDir, { recursive: true, force: true })
  sharedDataDir = undefined
})

const DEFAULT_MODEL = 'ggml-large-v3-turbo-q5_0.bin'
const SMALL = 'ggml-small.bin'

// The microphone records 3 s and the system audio 6 s, so the fake whisper-server (which answers
// by the uploaded audio's duration) tells the Channels apart.
const MICROPHONE_MS = 3_000
const SYSTEM_MS = 6_000

/** A fake model that transcribes the microphone and the system audio as given. */
const model = (
  microphone: FakeInferenceAnswer,
  system: FakeInferenceAnswer
): FakeWhisperBehavior => ({
  // Any other audio (an imported file).
  inference: transcriptAnswer([{ start: 0, end: 1, text: 'Importado.' }]),
  inferenceByDurationMs: { [MICROPHONE_MS]: microphone, [SYSTEM_MS]: system }
})

const turbo = model(
  transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia.' }]),
  transcriptAnswer([
    { start: 0, end: 1.8, text: 'Oi, tudo bem?' },
    { start: 2.1, end: 3.9, text: 'Tudo ótimo.' },
    { start: 4, end: 5.8, text: 'Vamos começar.' }
  ])
)
// Hears less of the other side: "Oi, tudo bem?" and "Vamos começar." are gone.
const small = model(
  transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia!' }]),
  transcriptAnswer([{ start: 2.1, end: 3.9, text: 'Tudo otimo.' }])
)

const turn = (startS: number, endS: number, speaker: number) => ({
  startMs: startS * 1000,
  endMs: endS * 1000,
  speaker
})
/** Two voices on the system audio: 7 speaks at 0–2 s and 4–6 s, 3 at 2–4 s. */
const twoVoices: FakeDiarization = { turns: [turn(0, 2, 7), turn(2, 4, 3), turn(4, 6, 7)] }

async function start(
  options: {
    models?: Record<string, FakeWhisperBehavior>
    diarization?: FakeDiarization
    dataDir?: string
  } = {}
): Promise<FakeModelsTestEngine> {
  const t = await startWithFakeModels(
    options.models ?? { [DEFAULT_MODEL]: turbo, [SMALL]: small },
    {
      fakeDiarization: options.diarization ?? twoVoices,
      dataDir: options.dataDir
    }
  )
  engines.push(t)
  return t
}

/** Records a live Meeting with speech on both Channels and waits until it is ready. */
async function recordReady(t: FakeModelsTestEngine): Promise<MeetingDetail> {
  const meeting = await t.engine.startMeeting()
  appendBothInFrames(t.engine, meeting.id, {
    microphone: tone(MICROPHONE_MS),
    system: tone(SYSTEM_MS)
  })
  await t.engine.stopMeeting(meeting.id)
  await t.waitForStage(meeting.id, 'ready')
  return t.engine.getMeeting(meeting.id)!
}

/** Runs `work` on the Meeting and waits until it is ready again. */
async function untilReadyAgain(
  t: FakeModelsTestEngine,
  meetingId: string,
  work: () => Promise<void>
): Promise<MeetingDetail> {
  const before = t.events.length
  await work()
  await t.waitForEvent(
    (e) =>
      t.events.indexOf(e) >= before &&
      e.type === 'meeting-stage-changed' &&
      e.meetingId === meetingId &&
      e.stage === 'ready'
  )
  return t.engine.getMeeting(meetingId)!
}

/** Re-transcribes the Meeting and waits until it is ready again. */
const retranscribe = (t: FakeModelsTestEngine, meetingId: string): Promise<MeetingDetail> =>
  untilReadyAgain(t, meetingId, () => t.engine.retranscribeMeeting(meetingId))

const stagesSince = (events: EngineEvent[], from: number, meetingId: string): string[] =>
  events
    .slice(from)
    .flatMap((e) =>
      e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
    )

const spokenBy = (meeting: MeetingDetail): [string, string | null][] =>
  meeting.finalTranscript.map((s) => [s.text, s.speaker])

/** The id of the Segment that says `text` in the transcript the Summary request carries. */
function segmentIdIn(request: { body: { messages: { content: string }[] } }, text: string): number {
  const line = request.body.messages
    .map((m) => m.content)
    .join('\n')
    .split('\n')
    .find((l) => l.includes(text))!
  return Number(/#(\d+)/.exec(line)![1])
}

/**
 * The Summary decides citing "Tudo ótimo.", takes an Action Item citing "Vamos começar." and
 * leaves an Open Question citing "Bom dia." (as the default model hears them).
 */
function summarizeCitingSegments(t: FakeModelsTestEngine): void {
  t.llm.answerWith((request) => ({
    body: chatCompletion({
      ...emptySummary(),
      decisions: [
        { text: 'Começar já.', evidenceSegmentIds: [segmentIdIn(request, 'Tudo ótimo.')] }
      ],
      actionItems: [
        {
          text: 'Preparar a pauta.',
          owner: null,
          dueDate: null,
          evidenceSegmentIds: [segmentIdIn(request, 'Vamos começar.')]
        }
      ],
      openQuestions: [
        { text: 'Quem abre?', evidenceSegmentIds: [segmentIdIn(request, 'Bom dia.')] }
      ]
    })
  }))
}

/** A recorded Meeting whose audio was kept, its Speakers renamed, summarized citing its Segments. */
async function keptMeeting(t: FakeModelsTestEngine): Promise<MeetingDetail> {
  t.engine.updateSettings({ audioRetentionDays: 7 })
  summarizeCitingSegments(t)
  const meeting = await recordReady(t)
  t.engine.renameSpeaker(meeting.id, 'Speaker 1', 'Ana')
  t.engine.renameSpeaker(meeting.id, 'Speaker 2', 'Bia')
  return t.engine.getMeeting(meeting.id)!
}

async function audioFilesOf(t: FakeModelsTestEngine, meetingId: string): Promise<string[]> {
  const files = await readdir(join(t.dataDir, 'audio'))
  return files.filter((file) => file.startsWith(meetingId)).sort()
}

describe('re-transcribing a Meeting', () => {
  test('replaces its Final Transcript with what the current model hears, through the usual stages', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)
    expect(spokenBy(meeting)).toEqual([
      ['Oi, tudo bem?', 'Ana'],
      ['Bom dia.', 'Me'],
      ['Tudo ótimo.', 'Bia'],
      ['Vamos começar.', 'Ana']
    ])
    t.engine.updateSettings({ transcriptionModel: SMALL })
    const from = t.events.length

    const again = await retranscribe(t, meeting.id)

    expect(stagesSince(t.events, from, meeting.id)).toEqual([
      'transcribing',
      'separating-speakers',
      'ready'
    ])
    expect(await t.whisperRequestsTo(SMALL)).toHaveLength(2)
    expect(again.finalTranscript.map((s) => s.text)).toEqual(['Bom dia!', 'Tudo otimo.'])
    expect(again.failureReason).toBeNull()
  })

  test('keeps the name of each voice still heard, now on its new label, and drops the others', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)
    t.engine.updateSettings({ transcriptionModel: SMALL })

    const again = await retranscribe(t, meeting.id)

    // Voice 3 ("Bia") speaks first now, so it is "Speaker 1"; voice 7 ("Ana") is no longer heard.
    expect(spokenBy(again)).toEqual([
      ['Bom dia!', 'Me'],
      ['Tudo otimo.', 'Bia']
    ])
    expect(again.speakers).toEqual([{ label: 'Speaker 1', name: 'Bia' }])
    expect(t.engine.exportMarkdown(meeting.id).markdown).not.toContain('Ana')
  })

  test('keeps the Summary, marked stale, citing the new Segments, and does not summarize again', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)
    expect(meeting.summary?.stale).toBe(false)
    t.engine.setActionItemDone(meeting.id, 'Preparar a pauta.', true)
    t.engine.updateSettings({ transcriptionModel: SMALL })

    const again = await retranscribe(t, meeting.id)

    expect(t.llm.requests).toHaveLength(1)
    expect(again.summary).toMatchObject({ stale: true, createdAt: meeting.summary!.createdAt })
    const idOf = (text: string): number => again.finalTranscript.find((s) => s.text === text)!.id
    expect(again.summary!.decisions).toEqual([
      { text: 'Começar já.', evidenceSegmentIds: [idOf('Tudo otimo.')] }
    ])
    // "Vamos começar." is no longer heard: its evidence is gone, the item stays, still checked.
    expect(again.summary!.actionItems).toEqual([
      { text: 'Preparar a pauta.', owner: null, dueDate: null, evidenceSegmentIds: [], done: true }
    ])
    expect(again.summary!.openQuestions).toEqual([
      { text: 'Quem abre?', evidenceSegmentIds: [idOf('Bom dia!')] }
    ])
  })

  test('a regenerated Summary is no longer stale', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)
    await retranscribe(t, meeting.id)
    summarizeCitingSegments(t)

    const regenerated = await untilReadyAgain(t, meeting.id, () =>
      t.engine.regenerateSummary(meeting.id)
    )

    expect(regenerated.summaryFailureReason).toBeNull()
    expect(regenerated.summary?.stale).toBe(false)
  })

  test('keeps the audio, still kept since the first time', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)

    const again = await retranscribe(t, meeting.id)

    expect(again.audioKeptAt).toBe(meeting.audioKeptAt)
    expect(await audioFilesOf(t, meeting.id)).toHaveLength(2)
  })

  test('uses the current Vocabulary', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)
    t.engine.updateSettings({ vocabulary: ['Thaynara'], transcriptionModel: SMALL })

    await retranscribe(t, meeting.id)

    expect((await t.whisperRequestsTo(SMALL)).map((r) => r.prompt)).toEqual([
      'Thaynara.',
      'Thaynara.'
    ])
  })

  test('keeps the name given to "Others" when the voices still cannot be told apart', async () => {
    const t = await start({ diarization: { fail: 'Could not load the model' } })
    t.engine.updateSettings({ audioRetentionDays: null })
    const meeting = await recordReady(t)
    t.engine.renameSpeaker(meeting.id, 'Others', 'Carla')
    t.engine.updateSettings({ transcriptionModel: SMALL })

    const again = await retranscribe(t, meeting.id)

    expect(spokenBy(again)).toEqual([
      ['Bom dia!', 'Me'],
      ['Tudo otimo.', 'Carla']
    ])
  })
})

describe('re-transcribing is refused', () => {
  test('when the audio was not kept, with a clear reason', async () => {
    const t = await start()
    const meeting = await recordReady(t)

    await expect(t.engine.retranscribeMeeting(meeting.id)).rejects.toThrow(
      /audio was not kept.*cannot be transcribed again/
    )
    expect(t.engine.getMeeting(meeting.id)!.stage).toBe('ready')
  })

  test('when the kept audio was deleted under audio retention', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)
    t.engine.updateSettings({ audioRetentionDays: 0 })

    await expect(t.engine.retranscribeMeeting(meeting.id)).rejects.toThrow(/audio was not kept/)
  })

  test('for an imported Meeting, which never keeps its audio', async () => {
    const t = await start()
    t.engine.updateSettings({ audioRetentionDays: null })
    const meeting = await importReady(t)

    await expect(t.engine.retranscribeMeeting(meeting.id)).rejects.toThrow(/audio was not kept/)
  })

  test('while the Meeting is still being worked on', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)
    await t.engine.retranscribeMeeting(meeting.id)

    await expect(t.engine.retranscribeMeeting(meeting.id)).rejects.toThrow(
      'Only a ready Meeting can be transcribed again (this one is transcribing)'
    )
    await t.waitForStage(meeting.id, 'ready')
  })

  test('when asked twice at once', async () => {
    const t = await start()
    const meeting = await keptMeeting(t)

    const [first, second] = await Promise.allSettled([
      t.engine.retranscribeMeeting(meeting.id),
      t.engine.retranscribeMeeting(meeting.id)
    ])

    expect(first.status).toBe('fulfilled')
    expect(second).toMatchObject({
      status: 'rejected',
      reason: new Error('Only a ready Meeting can be transcribed again (this one is transcribing)')
    })
    await t.waitForStage(meeting.id, 'ready')
  })

  test('for an unknown Meeting', async () => {
    const t = await start()

    await expect(t.engine.retranscribeMeeting('nope')).rejects.toThrow('Meeting not found: nope')
  })
})

describe('when re-transcribing does not finish', () => {
  test('a failure leaves the Meeting ready as it was, saying why', async () => {
    const failing = model(
      { status: 500, body: { error: 'out of memory' } },
      { status: 500, body: { error: 'out of memory' } }
    )
    const t = await start({ models: { [DEFAULT_MODEL]: turbo, [SMALL]: failing } })
    const meeting = await keptMeeting(t)
    t.engine.updateSettings({ transcriptionModel: SMALL })

    const again = await retranscribe(t, meeting.id)

    expect(again.failureReason).toMatch(/^Could not transcribe it again: .*out of memory/)
    expect(again.finalTranscript).toEqual(meeting.finalTranscript)
    expect(again.speakers).toEqual(meeting.speakers)
    expect(again.summary).toEqual(meeting.summary)
  })

  test('the reason goes away with the next piece of work on the Meeting', async () => {
    const failing = model({ status: 500, body: 'x' }, { status: 500, body: 'x' })
    const t = await start({ models: { [DEFAULT_MODEL]: turbo, [SMALL]: failing } })
    const meeting = await keptMeeting(t)
    t.engine.updateSettings({ transcriptionModel: SMALL })
    await retranscribe(t, meeting.id)
    t.engine.updateSettings({ transcriptionModel: null })

    const again = await retranscribe(t, meeting.id)

    expect(again.failureReason).toBeNull()
  })

  test('deleting the Meeting meanwhile drops the work', async () => {
    const slow = model(
      { ...transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia!' }]), delayMs: 500 },
      transcriptAnswer([{ start: 2.1, end: 3.9, text: 'Tudo otimo.' }])
    )
    const t = await start({ models: { [DEFAULT_MODEL]: turbo, [SMALL]: slow } })
    const meeting = await keptMeeting(t)
    t.engine.updateSettings({ transcriptionModel: SMALL })
    await t.engine.retranscribeMeeting(meeting.id)

    await t.engine.deleteMeeting(meeting.id)
    await new Promise((resolve) => setTimeout(resolve, 800))

    expect(t.engine.getMeeting(meeting.id)).toBeUndefined()
    expect(await audioFilesOf(t, meeting.id)).toEqual([])
  })

  test('quitting meanwhile leaves the Meeting as it was at the next launch, audio kept', async () => {
    sharedDataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    const hanging = model(
      { ...transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia!' }]), delayMs: 60_000 },
      { ...transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia!' }]), delayMs: 60_000 }
    )
    const models = { [DEFAULT_MODEL]: turbo, [SMALL]: hanging }
    const first = await start({ models, dataDir: sharedDataDir })
    const meeting = await keptMeeting(first)
    first.engine.updateSettings({ transcriptionModel: SMALL })
    await first.engine.retranscribeMeeting(meeting.id)
    // Abandoned without closing, as a crash would leave it: still "transcribing" in the database.

    const next = await start({ models, dataDir: sharedDataDir })

    const after = next.engine.getMeeting(meeting.id)!
    expect(after.stage).toBe('ready')
    expect(after.failureReason).toBe(
      'Could not transcribe it again: Meeting Copilot quit before it finished'
    )
    expect(after.summary).toEqual(meeting.summary)
    expect(after.summaryFailureReason).toBeNull()
    expect(after.finalTranscript.map((s) => s.text)).toEqual(
      meeting.finalTranscript.map((s) => s.text)
    )
    expect(after.speakers).toEqual(meeting.speakers)
    expect(after.audioKeptAt).toBe(meeting.audioKeptAt)
    expect(await audioFilesOf(next, meeting.id)).toHaveLength(2)
  })

  test('quitting meanwhile keeps an earlier Summary failure, and a Meeting with no speech, as they were', async () => {
    sharedDataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    const silent = model(transcriptAnswer([]), transcriptAnswer([]))
    const hanging = model(
      { ...transcriptAnswer([]), delayMs: 60_000 },
      { ...transcriptAnswer([]), delayMs: 60_000 }
    )
    const models = { [DEFAULT_MODEL]: turbo, [SMALL]: hanging, 'ggml-large-v3-turbo.bin': silent }
    const first = await start({ models, dataDir: sharedDataDir })
    first.engine.updateSettings({ audioRetentionDays: null })
    first.llm.answerWith(() => ({ status: 401, body: { error: { message: 'No auth' } } }))
    const summaryFailed = await recordReady(first)
    first.engine.updateSettings({ transcriptionModel: 'ggml-large-v3-turbo.bin' })
    const noSpeech = await recordReady(first)
    expect(noSpeech.finalTranscript).toEqual([])
    first.engine.updateSettings({ transcriptionModel: SMALL })
    await first.engine.retranscribeMeeting(summaryFailed.id)
    await first.engine.retranscribeMeeting(noSpeech.id)

    const next = await start({ models, dataDir: sharedDataDir })

    for (const before of [summaryFailed, noSpeech]) {
      const after = next.engine.getMeeting(before.id)!
      expect(after).toMatchObject({
        stage: 'ready',
        failureReason: 'Could not transcribe it again: Meeting Copilot quit before it finished',
        summaryFailureReason: before.summaryFailureReason
      })
      expect(after.finalTranscript).toEqual(before.finalTranscript)
    }
    expect(summaryFailed.summaryFailureReason).toMatch(/401/)
  })

  test('closing meanwhile leaves the Meeting ready as it was', async () => {
    sharedDataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    const hanging = model(
      { ...transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia!' }]), delayMs: 60_000 },
      { ...transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia!' }]), delayMs: 60_000 }
    )
    const models = { [DEFAULT_MODEL]: turbo, [SMALL]: hanging }
    const first = await start({ models, dataDir: sharedDataDir })
    const meeting = await keptMeeting(first)
    first.engine.updateSettings({ transcriptionModel: SMALL })
    await first.engine.retranscribeMeeting(meeting.id)
    await first.waitForEvent(
      (e) =>
        e.type === 'transcriber-started' &&
        first.events.filter((x) => x.type === 'transcriber-started').length === 2
    )

    await first.dispose()
    engines.splice(engines.indexOf(first), 1)
    const next = await start({ models, dataDir: sharedDataDir })

    const after = next.engine.getMeeting(meeting.id)!
    expect(after.stage).toBe('ready')
    expect(after.failureReason).toMatch(/closed/)
    expect(after.finalTranscript.map((s) => s.text)).toEqual(
      meeting.finalTranscript.map((s) => s.text)
    )
  })
})
