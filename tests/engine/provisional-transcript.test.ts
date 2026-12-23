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

describe('the Provisional Transcript after the Meeting stops', () => {
  test('is replaced by the Final Transcript, and is never searched, exported or summarized', async () => {
    t = await startWithFakeWhisperServer({
      describeSound: {},
      // The whole microphone Channel (6 s), transcribed after stop.
      inferenceByDurationMs: {
        6_000: transcriptAnswer([{ start: 0, end: 4, text: 'Bom dia, pessoal.' }])
      }
    })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', concat(tone(4_000), zeros(2_000)))
    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 1)

    expect(described(t.engine.getProvisionalTranscript(meeting.id))).toEqual([
      ['microphone', 'Me', 0, 4_000, '440 Hz']
    ])
    expect(t.engine.getMeeting(meeting.id)?.finalTranscript).toEqual([])
    expect(t.engine.searchMeetings('440')).toEqual([])
    expect(t.engine.exportMarkdown(meeting.id).markdown).not.toContain('440 Hz')

    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    expect(t.engine.getProvisionalTranscript(meeting.id)).toEqual([])
    expect(t.engine.getMeeting(meeting.id)?.finalTranscript.map((s) => s.text)).toEqual([
      'Bom dia, pessoal.'
    ])
    expect(t.engine.searchMeetings('440')).toEqual([])
    expect(t.engine.searchMeetings('pessoal')).toHaveLength(1)
    expect(t.engine.exportMarkdown(meeting.id).markdown).not.toContain('440 Hz')
    const summaryRequests = JSON.stringify(t.llm.requests.map((r) => r.body))
    expect(summaryRequests).toContain('Bom dia, pessoal.')
    expect(summaryRequests).not.toContain('440 Hz')
  })

  test('stops: audio still waiting, or being transcribed, never reaches it', async () => {
    t = await startWithFakeWhisperServer({ describeSound: { delayMs: 300 } })
    const meeting = await t.engine.startMeeting()
    // Three phrases: the first is being transcribed when the Meeting stops, the others wait.
    appendInFrames(
      t.engine,
      meeting.id,
      'microphone',
      concat(tone(3_500, 300), zeros(800), tone(3_500, 500), zeros(800), tone(3_500, 700), zeros(800))
    )

    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    expect(provisionalSegments(t.events, meeting.id)).toEqual([])
    expect(t.engine.getProvisionalTranscript(meeting.id)).toEqual([])
    // The Final Transcript has every phrase.
    expect(t.engine.getMeeting(meeting.id)?.finalTranscript.map((s) => s.text)).toEqual([
      '300 Hz',
      '500 Hz',
      '700 Hz'
    ])
  })
})

describe('a word split between two chunks', () => {
  /** whisper-server's answer, texts as given (whisper puts a space before every word). */
  const whisperSays = (...segments: { start: number; end: number; text: string }[]) => ({
    body: { language: 'portuguese', segments }
  })
  /** Two phrases with a pause after each: two chunks, the second from 4 s on. */
  const twoPhrases = (): Int16Array =>
    concat(tone(3_500), zeros(800), tone(3_500), zeros(800))

  test('is joined back into the first chunk’s last Segment, which is announced again', async () => {
    t = await startWithFakeWhisperServer({
      inference: [
        whisperSays({ start: 0.5, end: 3.4, text: ' O pipel' }),
        whisperSays({ start: 0.4, end: 3, text: 'ine quebrou ontem.' })
      ]
    })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', twoPhrases())

    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 2)
    const [first, second] = provisionalSegments(t.events, meeting.id)
    expect(described([first])).toEqual([['microphone', 'Me', 500, 3_400, 'O pipeline']])
    expect(second.text).toBe('quebrou ontem.')
    // 0.4 s into the second chunk, which starts in the pause after the first phrase.
    expect(second.startMs).toBeGreaterThanOrEqual(3_500 + 400)
    expect(second.startMs).toBeLessThan(4_300 + 400)
    expect(t.engine.getProvisionalTranscript(meeting.id)).toEqual([first, second])
  })

  test('that ends the second chunk’s speech extends the first chunk’s last Segment', async () => {
    t = await startWithFakeWhisperServer({
      inference: [
        whisperSays({ start: 0.5, end: 3.4, text: ' Vamos ao orçam' }),
        whisperSays({ start: 0, end: 0.6, text: 'ento.' })
      ]
    })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', twoPhrases())

    await t.waitForEvent(
      () => provisionalSegments(t!.events, meeting.id)[0]?.text === 'Vamos ao orçamento.'
    )
    const [segment] = t.engine.getProvisionalTranscript(meeting.id)
    expect(segment).toMatchObject({ startMs: 500, text: 'Vamos ao orçamento.' })
    // Up to where "ento." ends, 0.6 s into the second chunk.
    expect(segment.endMs).toBeGreaterThanOrEqual(3_500 + 600)
    expect(segment.endMs).toBeLessThan(4_300 + 600)
  })

  test('is not joined across a silence that was never transcribed', async () => {
    t = await startWithFakeWhisperServer({
      inference: [
        whisperSays({ start: 0.5, end: 3.4, text: ' Bom dia' }),
        whisperSays({ start: 0.2, end: 1, text: 'pessoal.' })
      ]
    })
    const meeting = await t.engine.startMeeting()
    appendInFrames(
      t.engine,
      meeting.id,
      'microphone',
      concat(tone(3_500), zeros(800), zeros(4_000), tone(3_500), zeros(800))
    )

    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 2)
    expect(provisionalSegments(t.events, meeting.id).map((s) => s.text)).toEqual([
      'Bom dia',
      'pessoal.'
    ])
  })
})

describe('a Provisional Transcript that falls behind', () => {
  /** Phrases of 3.5 s, each followed by a 0.8 s pause, the nth one at `hz(n)`. */
  const phrases = (count: number, hz: (n: number) => number): Int16Array =>
    concat(...Array.from({ length: count }, (_, n) => concat(tone(3_500, hz(n)), zeros(800))))
  const provisionalEvents = (meetingId: string): EngineEvent[] =>
    t!.events.filter((e) => e.type === 'provisional-segments' && e.meetingId === meetingId)

  test('catches up by sending each Channel’s waiting chunks together', async () => {
    t = await startWithFakeWhisperServer({ describeSound: { delayMs: 300 } })
    const meeting = await t.engine.startMeeting()

    // Both sides say four phrases faster than a slow Whisper transcribes them one by one.
    appendBothInFrames(t.engine, meeting.id, {
      microphone: phrases(4, (n) => 300 + n * 100),
      system: phrases(4, (n) => 350 + n * 100)
    })

    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 8)
    const texts = (channel: string): string[] =>
      provisionalSegments(t!.events, meeting.id)
        .filter((s) => s.channel === channel)
        .map((s) => s.text)
    expect(texts('microphone')).toEqual(['300 Hz', '400 Hz', '500 Hz', '600 Hz'])
    expect(texts('system')).toEqual(['350 Hz', '450 Hz', '550 Hz', '650 Hz'])
    // The first chunk, then what each Channel had waiting meanwhile: three round trips, not eight.
    expect(provisionalEvents(meeting.id)).toHaveLength(3)
  })

  test('skips its oldest audio, keeping up with what is being said now', async () => {
    t = await startWithFakeWhisperServer({ describeSound: { delayMs: 500 } })
    const meeting = await t.engine.startMeeting()

    // ~60 s of phrases arrive while Whisper is busy with the first one (e.g. after a stall).
    appendInFrames(t.engine, meeting.id, 'microphone', phrases(14, (n) => 300 + n * 50))

    await t.waitForEvent(() => provisionalEvents(meeting.id).length === 2)
    await delay(200)
    const texts = provisionalSegments(t.events, meeting.id).map((s) => s.text)
    // The phrase being transcribed, then only the latest 30 s or less.
    expect(texts[0]).toBe('300 Hz')
    expect(texts.at(-1)).toBe('950 Hz')
    expect(texts.length).toBeLessThan(14)
    const kept = texts.slice(1)
    expect(kept.length * 4_300).toBeLessThanOrEqual(30_000)
    expect(provisionalEvents(meeting.id)).toHaveLength(2)

    // Nothing is lost for good: the Final Transcript has every phrase.
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')
    expect(t.engine.getMeeting(meeting.id)?.finalTranscript).toHaveLength(14)
  })
})

describe('when live transcription goes wrong', () => {
  const twoPhrases = (): Int16Array => concat(tone(3_500), zeros(800), tone(3_500), zeros(800))

  test('a chunk Whisper fails on is left out, and the Meeting goes on recording', async () => {
    t = await startWithFakeWhisperServer({
      inference: [
        { status: 500, body: 'out of memory' },
        transcriptAnswer([{ start: 0.5, end: 3, text: 'Ainda estou aqui.' }])
      ]
    })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', twoPhrases())

    await t.waitForEvent(() => provisionalSegments(t!.events, meeting.id).length === 1)
    expect(provisionalSegments(t.events, meeting.id).map((s) => s.text)).toEqual([
      'Ainda estou aqui.'
    ])
    expect(t.engine.getMeeting(meeting.id)?.stage).toBe('recording')
    expect(t.events.filter((e) => e.type === 'meeting-stage-changed')).toHaveLength(1)
  })

  test('a Meeting deleted while a chunk is being transcribed announces nothing more', async () => {
    t = await startWithFakeWhisperServer({ describeSound: { delayMs: 300 } })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', twoPhrases())

    await t.engine.deleteMeeting(meeting.id)
    await delay(800)

    expect(provisionalSegments(t.events, meeting.id)).toEqual([])
    expect(t.engine.getProvisionalTranscript(meeting.id)).toEqual([])
  })

  test('closing the engine while a chunk is being transcribed leaves the Meeting to recover', async () => {
    t = await startWithFakeWhisperServer({ describeSound: { delayMs: 300 } })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', twoPhrases())

    await t.engine.close()

    expect(provisionalSegments(t.events, meeting.id)).toEqual([])
  })
})
