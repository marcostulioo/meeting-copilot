import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, Segment } from '../../src/engine'
import type { TestEngine } from '../support/engine'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { appendBothInFrames, appendInFrames, concat, tone, zeros } from '../support/pcm'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** `ms` of a microphone's noise floor: faint noise, not silence, but no speech either. */
function quiet(ms: number): Int16Array {
  const samples = zeros(ms)
  let seed = 1
  for (let i = 0; i < samples.length; i++) {
    seed = (seed * 16_807) % 2_147_483_647
    samples[i] = (seed % 201) - 100
  }
  return samples
}

/**
 * `ms` of a tone broken into 250 ms syllables by 50 ms dips, like speech that goes on with no
 * pause: a steady tone would be taken for background noise after a while.
 */
function syllables(ms: number, hz = 440): Int16Array {
  const samples = tone(ms, hz)
  for (let start = 0; start < samples.length; start += 4_000) samples.fill(0, start + 3_200, start + 4_000)
  return samples
}

/** Every Provisional Transcript Segment the engine announced, latest version of each. */
function provisionalSegments(events: EngineEvent[], meetingId: string): Segment[] {
  const byId = new Map<number, Segment>()
  for (const event of events) {
    if (event.type !== 'provisional-segments' || event.meetingId !== meetingId) continue
    for (const segment of event.segments) byId.set(segment.id, segment)
  }
  return [...byId.values()].sort((a, b) => a.startMs - b.startMs)
}

const described = (segments: Segment[]): [string | null, string | null, number, number, string][] =>
  segments.map((s) => [s.channel, s.speaker, s.startMs, s.endMs, s.text])

describe('the Provisional Transcript of a live Meeting', () => {
  test('is announced while recording, each Channel’s speech labeled by Speaker', async () => {
    t = await startWithFakeWhisperServer({ describeSound: {} })
    const meeting = await t.engine.startMeeting()

    // Each side says something and pauses: a pause is where a chunk ends.
    appendBothInFrames(t.engine, meeting.id, {
      microphone: concat(tone(4_000, 440), zeros(2_000)),
      system: concat(zeros(1_000), tone(4_000, 660), zeros(1_000))
    })

    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 2)
    expect(described(provisionalSegments(t.events, meeting.id))).toEqual([
      ['microphone', 'Me', 0, 4_000, '440 Hz'],
      ['system', 'Others', 1_000, 5_000, '660 Hz']
    ])
    expect(t.engine.getMeeting(meeting.id)?.stage).toBe('recording')
  })
})

describe('chunks of a live Meeting’s audio', () => {
  test('give each Segment its time on the Meeting’s timeline, chunk after chunk', async () => {
    t = await startWithFakeWhisperServer({ describeSound: {} })
    const meeting = await t.engine.startMeeting()

    // Three phrases, each followed by a pause, on the microphone only.
    appendInFrames(
      t.engine,
      meeting.id,
      'microphone',
      concat(
        tone(3_500, 300),
        zeros(800),
        tone(4_000, 500),
        zeros(800),
        tone(6_000, 700),
        zeros(800)
      )
    )

    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 3)
    expect(described(provisionalSegments(t.events, meeting.id))).toEqual([
      ['microphone', 'Me', 0, 3_500, '300 Hz'],
      ['microphone', 'Me', 4_300, 8_300, '500 Hz'],
      ['microphone', 'Me', 9_100, 15_100, '700 Hz']
    ])
  })

  test('keep a Channel that started late on the Meeting’s timeline', async () => {
    t = await startWithFakeWhisperServer({ describeSound: {} })
    const meeting = await t.engine.startMeeting()

    appendInFrames(t.engine, meeting.id, 'microphone', zeros(3_000))
    // The system audio's capture delivers its first frame 3 s into the Meeting.
    appendInFrames(t.engine, meeting.id, 'system', concat(tone(4_000, 660), zeros(1_000)))

    const [segment] = await t
      .waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 1)
      .then(() => provisionalSegments(t!.events, meeting.id))
    expect(described([segment])).toEqual([['system', 'Others', 3_000, 7_000, '660 Hz']])
  })

  test('cut speech that never pauses after 10 seconds at most', async () => {
    t = await startWithFakeWhisperServer({ describeSound: {} })
    const meeting = await t.engine.startMeeting()

    appendInFrames(t.engine, meeting.id, 'microphone', syllables(25_000))

    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 2)
    const segments = provisionalSegments(t.events, meeting.id)
    expect(segments[0].startMs).toBe(0)
    expect(segments[0].endMs).toBeLessThanOrEqual(10_000)
    // Cut in the dip between two syllables: the next chunk starts with the next syllable.
    expect(segments[1].startMs - segments[0].endMs).toBe(50)
    expect(segments[1].endMs - segments[1].startMs).toBeLessThanOrEqual(10_000)
  })

  test('are never sent to Whisper when they hold only silence', async () => {
    // A Whisper that hears words in anything, as a real one can in silence.
    t = await startWithFakeWhisperServer({
      inference: transcriptAnswer([{ start: 0, end: 1, text: 'Obrigado.' }])
    })
    const meeting = await t.engine.startMeeting()

    appendBothInFrames(t.engine, meeting.id, { microphone: zeros(20_000), system: quiet(20_000) })
    await t.waitForEvent((e) => e.type === 'transcriber-started')
    await delay(300)

    expect(provisionalSegments(t.events, meeting.id)).toEqual([])
  })
})
