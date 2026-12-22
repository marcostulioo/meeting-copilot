import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, MeetingDetail } from '../../src/engine'
import type { FakeDiarization, TestEngine } from '../support/engine'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { appendBothInFrames, tone } from '../support/pcm'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const stagesOf = (events: EngineEvent[], meetingId: string): string[] =>
  events.flatMap((e) =>
    e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
  )

const turn = (startS: number, endS: number, speaker: number) => ({
  startMs: startS * 1000,
  endMs: endS * 1000,
  speaker
})

// The microphone records 3 s and the system audio 8 s, so the fake whisper-server (which answers
// by the uploaded audio's duration) tells the Channels apart.
const MICROPHONE_MS = 3_000
const SYSTEM_MS = 8_000
const twoChannels = {
  inferenceByDurationMs: {
    [MICROPHONE_MS]: transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia.' }]),
    [SYSTEM_MS]: transcriptAnswer([
      { start: 0, end: 2, text: 'Oi, tudo bem?' },
      { start: 2, end: 4, text: 'Tudo ótimo.' },
      { start: 4, end: 6, text: 'Vamos começar.' },
      { start: 6, end: 8, text: 'Pode ser.' }
    ])
  }
}

/** Records a live Meeting with speech on both Channels, stops it and waits until it is ready. */
async function recordLiveMeeting(
  diarization: FakeDiarization,
  overrides: Parameters<typeof startWithFakeWhisperServer>[1] = {}
): Promise<MeetingDetail> {
  t = await startWithFakeWhisperServer(twoChannels, { fakeDiarization: diarization, ...overrides })
  const meeting = await t.engine.startMeeting()
  appendBothInFrames(t.engine, meeting.id, {
    microphone: tone(MICROPHONE_MS),
    system: tone(SYSTEM_MS)
  })
  await t.engine.stopMeeting(meeting.id)
  await t.waitForStage(meeting.id, 'ready')
  return t.engine.getMeeting(meeting.id)!
}

const spokenBy = (meeting: MeetingDetail): [string, string | null][] =>
  meeting.finalTranscript.map((s) => [s.text, s.speaker])

describe('telling the other side of a live Meeting apart', () => {
  test('labels the system audio by voice, in order of appearance, and leaves "Me" alone', async () => {
    const meeting = await recordLiveMeeting({
      turns: [
        turn(0, 2, 5),
        turn(2, 4, 3),
        turn(4, 6, 5),
        // Separation also hears the microphone's voice leaking into the system audio here, but
        // "Me" is known from its Channel and never relabeled.
        turn(0.5, 1.5, 9)
        // 6–8 s: nobody, so that Segment stays "Others".
      ]
    })

    expect(stagesOf(t!.events, meeting.id)).toEqual([
      'recording',
      'transcribing',
      'separating-speakers',
      'summarizing',
      'ready'
    ])
    expect(spokenBy(meeting)).toEqual([
      ['Oi, tudo bem?', 'Speaker 1'],
      ['Bom dia.', 'Me'],
      ['Tudo ótimo.', 'Speaker 2'],
      ['Vamos começar.', 'Speaker 1'],
      ['Pode ser.', 'Others']
    ])
  })
})
