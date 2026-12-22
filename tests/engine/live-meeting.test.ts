import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import type { TestEngine } from '../support/engine'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { appendInFrames, tone } from '../support/pcm'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const stagesOf = (events: EngineEvent[], meetingId: string): string[] =>
  events.flatMap((e) => (e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []))

describe('a live Meeting', () => {
  test('starts recording as a live Meeting', async () => {
    t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })

    const meeting = await t.engine.startMeeting()

    expect(meeting).toMatchObject({ source: 'live', stage: 'recording', title: null, durationMs: null })
    expect(t.engine.listMeetings()).toEqual([meeting])
    expect(stagesOf(t.events, meeting.id)).toEqual(['recording'])
  })

  test('produces a Final Transcript labeled by Channel and merged in time order when stopped', async () => {
    t = await startWithFakeWhisperServer({
      inferenceByDurationMs: {
        // The microphone Channel records 3 s, the system audio 4 s.
        3_000: transcriptAnswer([
          { start: 0.5, end: 1.5, text: 'Bom dia, pessoal.' },
          { start: 2.0, end: 2.8, text: 'Pode começar.' }
        ]),
        4_000: transcriptAnswer([
          { start: 1.6, end: 1.9, text: 'Bom dia!' },
          { start: 3.0, end: 3.9, text: 'Vamos ao orçamento.' }
        ])
      }
    })

    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', tone(3_000))
    appendInFrames(t.engine, meeting.id, 'system', tone(4_000))
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    expect(stagesOf(t.events, meeting.id)).toEqual(['recording', 'transcribing', 'summarizing', 'ready'])
    const detail = t.engine.getMeeting(meeting.id)
    expect(detail).toMatchObject({ source: 'live', durationMs: 4_000, title: 'Weekly sync' })
    expect(detail?.finalTranscript.map((s) => [s.startMs, s.channel, s.speaker, s.text])).toEqual([
      [500, 'microphone', 'Me', 'Bom dia, pessoal.'],
      [1_600, 'system', 'Others', 'Bom dia!'],
      [2_000, 'microphone', 'Me', 'Pode começar.'],
      [3_000, 'system', 'Others', 'Vamos ao orçamento.']
    ])
  })
})
