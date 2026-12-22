import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  fixturePath,
  missingModelMessage,
  startTestEngine,
  whisperModel,
  type TestEngine
} from '../support/engine'

describe.skipIf(!whisperModel)(`importing an audio file (${missingModelMessage})`, () => {
  let t: TestEngine
  afterEach(async () => {
    await t?.dispose()
  })

  test('creates an imported Meeting that reaches ready with its Final Transcript', async () => {
    t = await startTestEngine()

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    expect(meeting.source).toBe('imported')

    await t.waitForStage(meeting.id, 'ready')

    const stages = t.events
      .filter((e) => e.type === 'meeting-stage-changed' && e.meetingId === meeting.id)
      .map((e) => (e.type === 'meeting-stage-changed' ? e.stage : undefined))
    expect(stages).toEqual(['transcribing', 'summarizing', 'ready'])

    const detail = t.engine.getMeeting(meeting.id)
    expect(detail?.stage).toBe('ready')
    expect(detail?.durationMs).toBeGreaterThan(7_500)
    expect(detail?.durationMs).toBeLessThan(8_500)

    // The fake provider's Summary (see tests/support/fake-llm-server.ts) was stored.
    expect(detail?.summary).not.toBeNull()
    expect(detail?.title).toBe('Weekly sync')

    const segments = detail?.finalTranscript ?? []
    expect(segments.length).toBeGreaterThan(0)
    const text = segments.map((s) => s.text).join(' ').toLowerCase()
    // Words every Whisper model gets right on this clip; exact wording depends on the model.
    expect(text).toContain('bom dia')
    expect(text).toContain('produto')
    for (const segment of segments) {
      expect(segment.speaker).toBeNull()
      expect(segment.endMs).toBeGreaterThan(segment.startMs)
      expect(segment.endMs).toBeLessThanOrEqual(8_500)
    }
  })

  test('keeps Meetings and their Final Transcripts when the engine restarts', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir })
      const older = await before.engine.importFile(fixturePath('planning-pt-br.m4a'))
      await before.waitForStage(older.id, 'ready')
      const newer = await before.engine.importFile(fixturePath('planning-pt-br.m4a'))
      await before.waitForStage(newer.id, 'ready')
      const transcript = before.engine.getMeeting(newer.id)?.finalTranscript
      await before.dispose()

      t = await startTestEngine({ dataDir })
      expect(t.engine.listMeetings().map((m) => m.id)).toEqual([newer.id, older.id])
      expect(t.engine.getMeeting(newer.id)?.finalTranscript).toEqual(transcript)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
