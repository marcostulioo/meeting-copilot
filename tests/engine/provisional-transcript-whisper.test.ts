import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, Segment } from '../../src/engine'
import {
  fixturePath,
  missingModelMessage,
  startTestEngine,
  whisperModel,
  type TestEngine
} from '../support/engine'
import { appendBothInFrames, concat, decodeToPcm, zeros } from '../support/pcm'

/** Every Provisional Transcript Segment announced, latest version of each, in time order. */
function provisionalSegments(events: EngineEvent[], meetingId: string): Segment[] {
  const byId = new Map<number, Segment>()
  for (const event of events) {
    if (event.type !== 'provisional-segments' || event.meetingId !== meetingId) continue
    for (const segment of event.segments) byId.set(segment.id, segment)
  }
  return [...byId.values()].sort((a, b) => a.startMs - b.startMs)
}

const said = (segments: Segment[]): string =>
  segments
    .map((s) => s.text)
    .join(' ')
    .toLowerCase()

describe.skipIf(!whisperModel)(
  `the Provisional Transcript with Whisper (${missingModelMessage})`,
  () => {
    let t: TestEngine
    afterEach(async () => {
      await t?.dispose()
    })

    test('transcribes each Channel live, then gives way to the Final Transcript', async () => {
      t = await startTestEngine()
      // The ~8 s clip, said on the microphone and then, after it, on the system audio.
      const speech = await decodeToPcm(fixturePath('planning-pt-br.m4a'))
      const speechMs = speech.length / 16
      const meeting = await t.engine.startMeeting()
      appendBothInFrames(t.engine, meeting.id, {
        microphone: concat(speech, zeros(speechMs + 2_000)),
        system: concat(zeros(speechMs + 1_000), speech, zeros(1_000))
      })

      // Everything said so far is transcribed live, before the Meeting stops.
      await t.waitForEvent(() => {
        const segments = provisionalSegments(t.events, meeting.id)
        return segments.some((s) => s.channel === 'system' && s.endMs > speechMs + 1_000 + speechMs - 2_000)
      })
      const live = provisionalSegments(t.events, meeting.id)
      const mine = live.filter((s) => s.speaker === 'Me')
      const theirs = live.filter((s) => s.speaker === 'Others')
      expect(mine.every((s) => s.channel === 'microphone' && s.endMs <= speechMs + 500)).toBe(true)
      expect(theirs.every((s) => s.channel === 'system' && s.startMs >= speechMs + 500)).toBe(true)
      // Words every Whisper model gets right on this clip, on both sides of the call.
      expect(said(mine)).toContain('bom dia')
      expect(said(theirs)).toContain('bom dia')
      expect(t.engine.getProvisionalTranscript(meeting.id)).toEqual(live)

      await t.engine.stopMeeting(meeting.id)
      await t.waitForStage(meeting.id, 'ready')

      expect(t.engine.getProvisionalTranscript(meeting.id)).toEqual([])
      const final = t.engine.getMeeting(meeting.id)!.finalTranscript
      expect(said(final.filter((s) => s.speaker === 'Me'))).toContain('bom dia')
      expect(said(final.filter((s) => s.speaker === 'Others'))).toContain('bom dia')
    })
  }
)
