import { existsSync } from 'node:fs'
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Meeting } from '../../src/engine'
import { fixturePath, type TestEngine } from '../support/engine'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'
import {
  startWithFakeWhisperServer,
  transcriptAnswer,
  type FakeWhisperBehavior
} from '../support/fake-whisper'
import { appendBothInFrames, tone } from '../support/pcm'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Engines started in a test, disposed in reverse order afterwards, all on one data folder so a
 * later engine is "the next launch" of an earlier one.
 */
const engines: TestEngine[] = []
let dataDir: string | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
  if (dataDir) await rm(dataDir, { recursive: true, force: true })
  dataDir = undefined
})

/** What time it is for the engines of the test; tests move it forward by hand. */
let nowMs: number
beforeEach(() => {
  nowMs = Date.parse('2026-12-01T10:00:00.000Z')
})
const clock = (): Date => new Date(nowMs)

const speech = transcriptAnswer([{ start: 0, end: 1, text: 'Bom dia.' }])

async function startEngine(
  behavior: FakeWhisperBehavior = { inference: speech },
  overrides: { audioRetentionCheckIntervalMs?: number } = {}
): Promise<TestEngine> {
  dataDir ??= await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
  const engine = await startWithFakeWhisperServer(behavior, { dataDir, clock, ...overrides })
  engines.push(engine)
  return engine
}

/** The audio files on disk for a Meeting, as `<meeting id>.<channel>.wav` in `audio/`. */
async function audioFilesOf(meetingId: string): Promise<string[]> {
  const files = await readdir(join(dataDir!, 'audio'))
  return files.filter((file) => file.startsWith(meetingId)).sort()
}

/** Records both Channels for a second, stops and waits until the Meeting is ready. */
async function recordReady(t: TestEngine): Promise<Meeting> {
  const meeting = await t.engine.startMeeting()
  appendBothInFrames(t.engine, meeting.id, { microphone: tone(1_000), system: tone(1_000) })
  await t.engine.stopMeeting(meeting.id)
  await t.waitForStage(meeting.id, 'ready')
  return meeting
}

describe('audio retention', () => {
  test('by default the audio is deleted after the Final Transcript, and none is marked as kept', async () => {
    const t = await startEngine()

    const meeting = await recordReady(t)

    expect(t.engine.getSettings().audioRetentionDays).toBe(0)
    expect(await audioFilesOf(meeting.id)).toEqual([])
    expect(t.engine.getMeeting(meeting.id)?.audioKeptAt).toBeNull()
  })

  /**
   * Records a Meeting that reaches ready while its audio cannot be deleted (the audio folder is
   * read-only), then makes the folder writable again.
   */
  async function recordReadyWithUndeletableAudio(t: TestEngine): Promise<Meeting> {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const audioDir = join(dataDir!, 'audio')
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, { microphone: tone(1_000), system: tone(1_000) })
    await chmod(audioDir, 0o555)
    try {
      await t.engine.stopMeeting(meeting.id)
      await t.waitForStage(meeting.id, 'ready')
    } finally {
      await chmod(audioDir, 0o755)
    }
    return meeting
  }

  test('audio whose deletion failed is marked as kept, and deleted at the next launch', async () => {
    const first = await startEngine()
    const meeting = await recordReadyWithUndeletableAudio(first)

    expect(await audioFilesOf(meeting.id)).toHaveLength(2)
    expect(first.engine.getMeeting(meeting.id)?.audioKeptAt).toBe('2026-12-01T10:00:00.000Z')

    const next = await startEngine()

    expect(await audioFilesOf(meeting.id)).toEqual([])
    expect(next.engine.getMeeting(meeting.id)?.audioKeptAt).toBeNull()
  })

  test('audio whose deletion failed is deleted again by the periodic check', async () => {
    const t = await startEngine({ inference: speech }, { audioRetentionCheckIntervalMs: 50 })
    const meeting = await recordReadyWithUndeletableAudio(t)

    await t.waitForEvent((e) => e.type === 'meeting-audio-deleted' && e.meetingId === meeting.id)

    expect(await audioFilesOf(meeting.id)).toEqual([])
    expect(t.engine.getMeeting(meeting.id)?.audioKeptAt).toBeNull()
  })

  test('keeping audio leaves both Channels on disk and marks the Meeting as having audio', async () => {
    const t = await startEngine()
    t.engine.updateSettings({ audioRetentionDays: 7 })

    const meeting = await recordReady(t)

    expect(await audioFilesOf(meeting.id)).toEqual([
      `${meeting.id}.microphone.wav`,
      `${meeting.id}.system.wav`
    ])
    expect(t.engine.getMeeting(meeting.id)?.audioKeptAt).toBe('2026-12-01T10:00:00.000Z')
    expect(t.engine.listMeetings()[0].audioKeptAt).toBe('2026-12-01T10:00:00.000Z')
  })

  test('kept audio older than the Setting is deleted when the engine starts, younger audio stays', async () => {
    const first = await startEngine()
    first.engine.updateSettings({ audioRetentionDays: 7 })
    const older = await recordReady(first)
    nowMs += 2 * DAY_MS
    const younger = await recordReady(first)

    nowMs += 6 * DAY_MS
    const next = await startEngine()

    expect(await audioFilesOf(older.id)).toEqual([])
    expect(next.engine.getMeeting(older.id)?.audioKeptAt).toBeNull()
    expect(await audioFilesOf(younger.id)).toHaveLength(2)
    expect(next.engine.getMeeting(younger.id)?.audioKeptAt).not.toBeNull()
    // The Meeting itself stays, with its Final Transcript.
    expect(next.engine.getMeeting(older.id)?.finalTranscript).toHaveLength(2)
  })

  test('kept audio expires while the app keeps running, checked periodically', async () => {
    const t = await startEngine({ inference: speech }, { audioRetentionCheckIntervalMs: 50 })
    t.engine.updateSettings({ audioRetentionDays: 1 })
    const meeting = await recordReady(t)

    nowMs += DAY_MS
    await t.waitForEvent((e) => e.type === 'meeting-audio-deleted' && e.meetingId === meeting.id)

    expect(await audioFilesOf(meeting.id)).toEqual([])
    expect(t.engine.getMeeting(meeting.id)?.audioKeptAt).toBeNull()
  })

  test('with null the audio is kept until the Meeting is deleted', async () => {
    const first = await startEngine()
    first.engine.updateSettings({ audioRetentionDays: null })
    const meeting = await recordReady(first)

    nowMs += 3_000 * DAY_MS
    const next = await startEngine()

    expect(await audioFilesOf(meeting.id)).toHaveLength(2)
    await next.engine.deleteMeeting(meeting.id)
    expect(await audioFilesOf(meeting.id)).toEqual([])
  })

  test('lowering the Setting deletes, at once, audio already kept longer than the new value', async () => {
    const t = await startEngine()
    t.engine.updateSettings({ audioRetentionDays: 30 })
    const older = await recordReady(t)
    nowMs += 3 * DAY_MS
    const younger = await recordReady(t)
    nowMs += DAY_MS

    t.engine.updateSettings({ audioRetentionDays: 2 })

    expect(await audioFilesOf(older.id)).toEqual([])
    expect(await audioFilesOf(younger.id)).toHaveLength(2)
    t.engine.updateSettings({ audioRetentionDays: 0 })
    expect(await audioFilesOf(younger.id)).toEqual([])
  })

  test('never deletes the audio of a Meeting that is not ready: an interrupted one stays finishable', async () => {
    const crashed = await startEngine()
    crashed.engine.updateSettings({ audioRetentionDays: 0 })
    const interrupted = await crashed.engine.startMeeting()
    appendBothInFrames(crashed.engine, interrupted.id, {
      microphone: tone(1_000),
      system: tone(1_000)
    })

    nowMs += 400 * DAY_MS
    const next = await startEngine({ inference: speech }, { audioRetentionCheckIntervalMs: 20 })
    next.engine.updateSettings({ audioRetentionDays: 0 })
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(next.engine.getMeeting(interrupted.id)?.stage).toBe('interrupted')
    expect(await audioFilesOf(interrupted.id)).toHaveLength(2)
    await next.engine.finishMeeting(interrupted.id)
    await next.waitForStage(interrupted.id, 'ready')
    expect(next.engine.getMeeting(interrupted.id)?.finalTranscript).toHaveLength(2)
  })

  test('never deletes the audio a failed recording keeps for its retry', async () => {
    const t = await startEngine(
      { inference: [{ status: 500, body: 'model crashed' }, speech] },
      { audioRetentionCheckIntervalMs: 20 }
    )
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, { microphone: tone(1_000), system: tone(1_000) })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'failed')

    nowMs += 400 * DAY_MS
    t.engine.updateSettings({ audioRetentionDays: 0 })
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(await audioFilesOf(meeting.id)).toHaveLength(2)
  })

  test("keeps nothing of an imported Meeting: its audio is the User's own file", async () => {
    const t = await startEngine()
    t.engine.updateSettings({ audioRetentionDays: null })

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'ready')

    expect(t.engine.getMeeting(meeting.id)?.audioKeptAt).toBeNull()
    expect(existsSync(join(dataDir!, 'tmp', `${meeting.id}.wav`))).toBe(false)
  })

  test('a quit while summarizing keeps the audio that was kept', async () => {
    const crashed = await startEngine()
    crashed.engine.updateSettings({ audioRetentionDays: 7 })
    crashed.llm.answerWith(() => ({ body: chatCompletion(emptySummary()), delayMs: 60_000 }))
    const meeting = await crashed.engine.startMeeting()
    appendBothInFrames(crashed.engine, meeting.id, { microphone: tone(1_000), system: tone(1_000) })
    await crashed.engine.stopMeeting(meeting.id)
    await crashed.waitForStage(meeting.id, 'summarizing')

    const next = await startEngine()

    expect(next.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'ready',
      audioKeptAt: '2026-12-01T10:00:00.000Z'
    })
    expect(await audioFilesOf(meeting.id)).toHaveLength(2)
  })

  test.each([
    [-1, 'Audio retention must be a whole number of days from 0 to 3650, or null to keep audio'],
    [1.5, 'Audio retention must be a whole number of days'],
    [3651, 'Audio retention must be a whole number of days'],
    ['7', 'Audio retention must be a whole number of days']
  ])('refuses %j days', async (days, reason) => {
    const t = await startEngine()

    expect(() => t.engine.updateSettings({ audioRetentionDays: days as number })).toThrow(reason)
    expect(t.engine.getSettings().audioRetentionDays).toBe(0)
  })
})
