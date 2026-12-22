import { afterEach, describe, expect, test } from 'vitest'
import {
  fixturePath,
  missingModelMessage,
  startTestEngine,
  whisperModel,
  type TestEngine
} from '../support/engine'
import { appendInFrames, concat, decodeToPcm, zeros } from '../support/pcm'

describe.skipIf(!whisperModel)(
  `transcribing a live Meeting with Whisper (${missingModelMessage})`,
  () => {
    let t: TestEngine
    afterEach(async () => {
      await t?.dispose()
    })

    test('labels each Channel’s speech by Speaker and keeps the conversation in time order', async () => {
      t = await startTestEngine()
      // The ~8 s clip, said first on the microphone and then, after it, on the system audio.
      const speech = await decodeToPcm(fixturePath('planning-pt-br.m4a'))
      const gap = zeros(1_000)
      const meeting = await t.engine.startMeeting()
      appendInFrames(
        t.engine,
        meeting.id,
        'microphone',
        concat(speech, gap, zeros(speech.length / 16))
      )
      appendInFrames(t.engine, meeting.id, 'system', concat(zeros(speech.length / 16), gap, speech))

      await t.engine.stopMeeting(meeting.id)
      await t.waitForStage(meeting.id, 'ready')

      const detail = t.engine.getMeeting(meeting.id)!
      const handover = speech.length / 16 + 500
      expect(detail.durationMs).toBeGreaterThan(16_000)

      const mine = detail.finalTranscript.filter((s) => s.speaker === 'Me')
      const theirs = detail.finalTranscript.filter((s) => s.speaker === 'Others')
      expect(mine.length).toBeGreaterThan(0)
      expect(theirs.length).toBeGreaterThan(0)
      expect(mine.every((s) => s.channel === 'microphone' && s.startMs < handover)).toBe(true)
      expect(theirs.every((s) => s.channel === 'system' && s.startMs > handover)).toBe(true)
      // Words every Whisper model gets right on this clip, on both sides of the call.
      for (const side of [mine, theirs]) {
        expect(
          side
            .map((s) => s.text)
            .join(' ')
            .toLowerCase()
        ).toContain('bom dia')
      }
      // Merged in time order: all of "Me" first, then all of "Others".
      expect(detail.finalTranscript.map((s) => s.speaker)).toEqual([
        ...mine.map(() => 'Me'),
        ...theirs.map(() => 'Others')
      ])
    })
  }
)
