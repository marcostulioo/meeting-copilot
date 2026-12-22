import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import { fakeWhisperServer, fixturePath, startTestEngine, type TestEngine } from '../support/engine'
import { transcriptAnswer, type FakeWhisperBehavior } from '../support/fake-whisper'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'
import { appendBothInFrames, appendInFrames, tone, zeros } from '../support/pcm'

/**
 * Engines started in a test, closed in reverse order afterwards. A "crashed" engine is one
 * the test stops using without closing it, as a crash or a shutdown would leave it: the next
 * engine is started on the same data folder while the first one never got to clean up.
 */
const engines: TestEngine[] = []
let dataDir: string | undefined
afterEach(async () => {
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = undefined
})

/** Starts an engine on the test's data folder whose whisper-server behaves as `behavior` says. */
async function startEngine(behavior: FakeWhisperBehavior): Promise<TestEngine> {
  dataDir ??= await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
  const modelPath = join(dataDir, `fake-model-${engines.length}.json`)
  await writeFile(modelPath, JSON.stringify(behavior))
  const engine = await startTestEngine({
    dataDir,
    transcription: { modelPath, whisperServerPath: fakeWhisperServer, vadModelPath: undefined }
  })
  engines.push(engine)
  return engine
}

async function audioFilesOf(meetingId: string): Promise<string[]> {
  const files = await readdir(join(dataDir!, 'audio'))
  return files.filter((file) => file.startsWith(meetingId)).sort()
}

const stagesOf = (events: EngineEvent[], meetingId: string): string[] =>
  events.flatMap((e) =>
    e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
  )

describe('a Meeting interrupted while recording', () => {
  test('is found as interrupted by the next engine and finished from the audio saved so far', async () => {
    const crashed = await startEngine({ inference: transcriptAnswer([]) })
    const meeting = await crashed.engine.startMeeting()
    appendBothInFrames(crashed.engine, meeting.id, { microphone: tone(3_000), system: tone(4_000) })

    const next = await startEngine({
      inferenceByDurationMs: {
        3_000: transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia, pessoal.' }]),
        4_000: transcriptAnswer([{ start: 1.6, end: 1.9, text: 'Bom dia!' }])
      }
    })

    expect(next.engine.listMeetings()).toEqual([
      expect.objectContaining({
        id: meeting.id,
        source: 'live',
        stage: 'interrupted',
        failureReason: 'Meeting Copilot quit while this Meeting was recording',
        durationMs: 4_000
      })
    ])

    await next.engine.finishMeeting(meeting.id)
    await next.waitForStage(meeting.id, 'ready')

    expect(stagesOf(next.events, meeting.id)).toEqual(['transcribing', 'summarizing', 'ready'])
    const detail = next.engine.getMeeting(meeting.id)
    expect(detail).toMatchObject({
      stage: 'ready',
      failureReason: null,
      durationMs: 4_000,
      title: 'Weekly sync'
    })
    expect(detail?.finalTranscript.map((s) => [s.startMs, s.speaker, s.text])).toEqual([
      [500, 'Me', 'Bom dia, pessoal.'],
      [1_600, 'Others', 'Bom dia!']
    ])
    expect(await audioFilesOf(meeting.id)).toEqual([])
  })

  test('skips a Channel that saved only zeros, as stopping would', async () => {
    const crashed = await startEngine({ inference: transcriptAnswer([]) })
    const meeting = await crashed.engine.startMeeting()
    appendBothInFrames(crashed.engine, meeting.id, {
      microphone: tone(2_000),
      system: zeros(3_000)
    })

    const next = await startEngine({
      inferenceByDurationMs: {
        2_000: transcriptAnswer([{ start: 0.2, end: 1.5, text: 'Alguém me ouve?' }]),
        3_000: transcriptAnswer([{ start: 0, end: 3, text: 'Obrigado por assistir.' }])
      }
    })
    await next.engine.finishMeeting(meeting.id)
    await next.waitForStage(meeting.id, 'ready')

    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      durationMs: 3_000,
      finalTranscript: [expect.objectContaining({ speaker: 'Me', text: 'Alguém me ouve?' })]
    })
  })

  test('with no audio saved at all finishes ready, with an empty Final Transcript', async () => {
    const crashed = await startEngine({ inference: transcriptAnswer([]) })
    const meeting = await crashed.engine.startMeeting()

    const next = await startEngine({ inference: transcriptAnswer([]) })
    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'interrupted',
      durationMs: 0
    })

    await next.engine.finishMeeting(meeting.id)
    await next.waitForStage(meeting.id, 'ready')
    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      durationMs: 0,
      finalTranscript: [],
      summary: null
    })
  })

  test('discarding it deletes the Meeting and its audio', async () => {
    const crashed = await startEngine({ inference: transcriptAnswer([]) })
    const meeting = await crashed.engine.startMeeting()
    appendInFrames(crashed.engine, meeting.id, 'microphone', tone(1_000))

    const next = await startEngine({ inference: transcriptAnswer([]) })
    await next.engine.deleteMeeting(meeting.id)

    expect(next.engine.listMeetings()).toEqual([])
    expect(await audioFilesOf(meeting.id)).toEqual([])
    expect(next.events).toContainEqual({ type: 'meeting-deleted', meetingId: meeting.id })
  })

  test('is finished once: a second request while it is being transcribed is refused', async () => {
    const crashed = await startEngine({ inference: transcriptAnswer([]) })
    const meeting = await crashed.engine.startMeeting()
    appendInFrames(crashed.engine, meeting.id, 'microphone', tone(1_000))

    const next = await startEngine({ inference: transcriptAnswer([]) })
    await next.engine.finishMeeting(meeting.id)
    await expect(next.engine.finishMeeting(meeting.id)).rejects.toThrow(/this one is transcribing/)
    await next.waitForStage(meeting.id, 'ready')
  })

  test('closing the engine while it is being finished leaves it interrupted', async () => {
    const crashed = await startEngine({ inference: transcriptAnswer([]) })
    const meeting = await crashed.engine.startMeeting()
    appendInFrames(crashed.engine, meeting.id, 'microphone', tone(1_000))

    const next = await startEngine({
      inference: { ...transcriptAnswer([{ start: 0, end: 1, text: 'Oi.' }]), delayMs: 60_000 }
    })
    await next.engine.finishMeeting(meeting.id)
    await next.engine.close()

    expect(await next.waitForStage(meeting.id, 'interrupted')).toMatchObject({
      reason: 'Meeting Copilot was closed before the Final Transcript finished'
    })
    expect(await audioFilesOf(meeting.id)).toEqual([`${meeting.id}.microphone.wav`])
    await expect(next.engine.finishMeeting(meeting.id)).rejects.toThrow(/engine has been closed/)

    const after = await startEngine({ inference: transcriptAnswer([]) })
    expect(after.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'interrupted',
      durationMs: 1_000
    })
  })
})

describe('a Meeting whose work was cut short when Meeting Copilot quit', () => {
  /** Answers so late that the engine is always gone first, as when the app crashed mid-job. */
  const neverAnswered = {
    ...transcriptAnswer([{ start: 0, end: 1, text: 'Oi.' }]),
    delayMs: 60_000
  }

  test('a live Meeting being transcribed is interrupted, and can be finished from its audio', async () => {
    const crashed = await startEngine({ inference: neverAnswered })
    const meeting = await crashed.engine.startMeeting()
    appendInFrames(crashed.engine, meeting.id, 'microphone', tone(2_000))
    await crashed.engine.stopMeeting(meeting.id)

    const next = await startEngine({
      inference: transcriptAnswer([{ start: 0.1, end: 1.2, text: 'Recuperado.' }])
    })

    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'interrupted',
      failureReason: 'Meeting Copilot quit before the Final Transcript finished',
      durationMs: 2_000
    })
    await next.engine.finishMeeting(meeting.id)
    await next.waitForStage(meeting.id, 'ready')
    expect(next.engine.getMeeting(meeting.id)?.finalTranscript.map((s) => s.text)).toEqual([
      'Recuperado.'
    ])
  })

  test('an imported Meeting being transcribed fails with a reason: its file must be imported again', async () => {
    const crashed = await startEngine({ inference: neverAnswered })
    const meeting = await crashed.engine.importFile(fixturePath('planning-pt-br.m4a'))
    // The import's decoded copy, sent to whisper-server, is what the quit leaves behind.
    const leftovers = async (): Promise<string[]> =>
      (await readdir(join(dataDir!, 'tmp'))).filter((file) => file.startsWith(meeting.id))
    await expect.poll(leftovers).toHaveLength(1)

    const next = await startEngine({ inference: transcriptAnswer([]) })

    expect(await leftovers()).toEqual([])
    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'failed',
      failureReason:
        'Meeting Copilot quit before the Final Transcript finished. Import the file again.'
    })
    await expect(next.engine.finishMeeting(meeting.id)).rejects.toThrow(/this one is failed/)
  })

  test('a Meeting being summarized is ready with its Final Transcript, and its Summary can be generated again', async () => {
    const crashed = await startEngine({
      inference: transcriptAnswer([{ start: 0, end: 1, text: 'Decidimos lançar na sexta.' }])
    })
    crashed.llm.answerWith(() => ({ body: chatCompletion(emptySummary()), delayMs: 60_000 }))
    const meeting = await crashed.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await crashed.waitForStage(meeting.id, 'summarizing')

    const next = await startEngine({ inference: transcriptAnswer([]) })

    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'ready',
      summary: null,
      summaryFailureReason: 'Meeting Copilot quit before the Summary finished',
      finalTranscript: [expect.objectContaining({ text: 'Decidimos lançar na sexta.' })]
    })
    await next.engine.regenerateSummary(meeting.id)
    await next.waitForStage(meeting.id, 'ready')
    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      title: 'Weekly sync',
      summaryFailureReason: null
    })
  })
})

describe('finishing a Meeting', () => {
  test('tries a live Meeting whose Final Transcript failed again, from the audio it kept', async () => {
    const t = await startEngine({
      inference: [
        { status: 500, body: 'model crashed' },
        transcriptAnswer([{ start: 0.2, end: 0.9, text: 'Agora foi.' }])
      ]
    })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', tone(1_000))
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'failed')

    await t.engine.finishMeeting(meeting.id)
    await t.waitForEvent(
      (e) => e.type === 'meeting-stage-changed' && e.meetingId === meeting.id && e.stage === 'ready'
    )

    expect(stagesOf(t.events, meeting.id)).toEqual([
      'recording',
      'transcribing',
      'failed',
      'transcribing',
      'summarizing',
      'ready'
    ])
    expect(t.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'ready',
      failureReason: null,
      durationMs: 1_000,
      finalTranscript: [expect.objectContaining({ speaker: 'Me', text: 'Agora foi.' })]
    })
    expect(await audioFilesOf(meeting.id)).toEqual([])
  })

  test('refuses to try an imported Meeting again: its audio was never kept', async () => {
    const t = await startEngine({ inference: { status: 500, body: 'model crashed' } })
    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'failed')

    await expect(t.engine.finishMeeting(meeting.id)).rejects.toThrow(/\(this one is failed\)/)
  })

  test('refuses a Meeting that is not interrupted and an unknown one', async () => {
    const t = await startEngine({
      inference: transcriptAnswer([{ start: 0, end: 1, text: 'Oi.' }])
    })
    const recording = await t.engine.startMeeting()
    await expect(t.engine.finishMeeting(recording.id)).rejects.toThrow(
      /Only an interrupted Meeting.*\(this one is recording\)/
    )
    appendInFrames(t.engine, recording.id, 'microphone', tone(1_000))
    await t.engine.stopMeeting(recording.id)
    await t.waitForStage(recording.id, 'ready')

    await expect(t.engine.finishMeeting(recording.id)).rejects.toThrow(/\(this one is ready\)/)
    await expect(t.engine.finishMeeting('unknown')).rejects.toThrow(/Meeting not found/)
    expect(stagesOf(t.events, recording.id).at(-1)).toBe('ready')
  })
})
