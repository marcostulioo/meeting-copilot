import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import {
  fakeWhisperServer,
  fixturePath,
  startTestEngine,
  type TestEngine
} from '../support/engine'
import {
  transcriptAnswer,
  type FakeWhisperBehavior
} from '../support/fake-whisper'
import { appendBothInFrames, appendInFrames, tone } from '../support/pcm'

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
    const t = await startEngine({ inference: transcriptAnswer([{ start: 0, end: 1, text: 'Oi.' }]) })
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
