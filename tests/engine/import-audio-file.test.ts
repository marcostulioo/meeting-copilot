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
    expect(stages).toEqual(['transcribing', 'ready'])

    const detail = t.engine.getMeeting(meeting.id)
    expect(detail?.stage).toBe('ready')
    expect(detail?.durationMs).toBeGreaterThan(7_500)
    expect(detail?.durationMs).toBeLessThan(8_500)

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
})
