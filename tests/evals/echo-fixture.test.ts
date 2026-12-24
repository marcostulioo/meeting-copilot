import { describe, expect, it } from 'vitest'
import {
  buildEchoMeeting,
  parseOverlaps,
  roomNoise,
  speakerEcho,
  type EchoScenario
} from '../../evals/lib/echo-fixture'
import type { MeetingGroundTruth } from '../../evals/lib/ground-truth'

const RATE = 1_000 // 1 sample per ms keeps the arithmetic readable

const rms = (samples: ArrayLike<number>, from = 0, to = samples.length): number => {
  let sum = 0
  for (let i = from; i < to; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / Math.max(1, to - from))
}

/** A meeting where Ana (the User) speaks 0–100 ms, Bruno 200–400 ms, Ana again 500–600 ms. */
const truth = {
  id: 'meeting',
  speakers: [
    { id: 'ana', name: 'Ana', voice: 'Luciana', rate: 180 },
    { id: 'bruno', name: 'Bruno', voice: 'Reed', rate: 175 }
  ],
  turns: [
    { speaker: 'ana', text: 'Bom dia.', startMs: 0, endMs: 100 },
    { speaker: 'bruno', text: 'Vamos ao deploy.', startMs: 200, endMs: 400 },
    { speaker: 'ana', text: 'Combinado.', startMs: 500, endMs: 600 }
  ]
} as unknown as MeetingGroundTruth

const meetingAudio = (): Int16Array => {
  const samples = new Int16Array(700)
  for (let i = 0; i < samples.length; i++) samples[i] = i % 2 === 0 ? 8_000 : -8_000
  return samples
}

const headphones: EchoScenario = { name: 'headphones', echo: null, noiseDbfs: -200 }

describe('parseOverlaps', () => {
  it('reads the overlaps of each meeting', () => {
    expect(
      parseOverlaps({
        schemaVersion: 1,
        meetings: { meeting: [{ turn: 2, offsetMs: 50, text: 'Sim.' }] }
      })
    ).toEqual({
      schemaVersion: 1,
      meetings: { meeting: [{ turn: 2, offsetMs: 50, text: 'Sim.' }] }
    })
  })

  it.each([
    [{ schemaVersion: 2, meetings: {} }, 'schemaVersion 1'],
    [{ schemaVersion: 1, meetings: { m: 'x' } }, 'must be a list'],
    [{ schemaVersion: 1, meetings: { m: [3] } }, 'must be an object'],
    [{ schemaVersion: 1, meetings: { m: [{ turn: 0, offsetMs: 0, text: 'a' }] } }, '1-based'],
    [{ schemaVersion: 1, meetings: { m: [{ turn: 1, offsetMs: -1, text: 'a' }] } }, 'offsetMs'],
    [{ schemaVersion: 1, meetings: { m: [{ turn: 1, offsetMs: 0, text: ' ' }] } }, 'blank']
  ])('refuses %j', (value, reason) => {
    expect(() => parseOverlaps(value)).toThrow(reason)
  })
})

describe('buildEchoMeeting', () => {
  it('puts the User on the microphone and everyone else on the system audio', () => {
    const audio = meetingAudio()
    const built = buildEchoMeeting(audio, RATE, truth, [], [], headphones)

    expect(rms(built.microphone, 0, 100)).toBeCloseTo(8_000)
    expect(rms(built.microphone, 200, 400)).toBe(0)
    expect(rms(built.system, 0, 100)).toBe(0)
    expect(rms(built.system, 200, 400)).toBeCloseTo(8_000)
    expect(built.userSpeech).toEqual([
      { startMs: 0, endMs: 100, text: 'Bom dia.', overlap: false },
      { startMs: 500, endMs: 600, text: 'Combinado.', overlap: false }
    ])
  })

  it('adds what the User says over another Speaker, at its offset into that turn', () => {
    const clip = new Int16Array(50).fill(1_000)
    const built = buildEchoMeeting(
      meetingAudio(),
      RATE,
      truth,
      [{ turn: 2, offsetMs: 30, text: 'Sim.' }],
      [clip],
      headphones
    )

    expect(rms(built.microphone, 230, 280)).toBeCloseTo(1_000)
    expect(rms(built.microphone, 290, 400)).toBe(0)
    expect(built.userSpeech[1]).toEqual({ startMs: 230, endMs: 280, text: 'Sim.', overlap: true })
  })

  it('refuses an overlap on the User’s own turn, past the meeting or on a turn it lacks', () => {
    const clip = new Int16Array(50)
    const build = (turn: number, offsetMs: number) => () =>
      buildEchoMeeting(
        meetingAudio(),
        RATE,
        truth,
        [{ turn, offsetMs, text: 'x' }],
        [clip],
        headphones
      )

    expect(build(1, 0)).toThrow("the User's own")
    expect(build(2, 480)).toThrow('past the meeting')
    expect(build(9, 0)).toThrow('no turn 9')
  })

  it('with the call on speakers, the microphone hears the others, quieter and late', () => {
    const scenario: EchoScenario = {
      name: 'speakers',
      echo: { gainDb: -20, delayMs: 50 },
      noiseDbfs: -200
    }
    const rate = 16_000
    const at = (ms: number): number => (ms * rate) / 1000
    // Bruno's turn is a 1 kHz tone; the User's turns are silent.
    const audio = new Int16Array(at(700))
    for (let i = at(200); i < at(400); i++) {
      audio[i] = Math.round(10_000 * Math.sin((2 * Math.PI * 1_000 * i) / rate))
    }
    const built = buildEchoMeeting(audio, rate, truth, [], [], scenario)

    expect(rms(built.microphone, at(100), at(250))).toBe(0)
    const level =
      20 * Math.log10(rms(built.microphone, at(300), at(400)) / rms(built.system, at(300), at(400)))
    expect(level).toBeGreaterThan(-24)
    expect(level).toBeLessThan(-14)
  })
})

describe('speakerEcho', () => {
  it('attenuates by the gain and delays by the delay, cutting what a laptop speaker cannot play', () => {
    const rate = 16_000
    const tone = (hz: number) =>
      Int16Array.from({ length: rate }, (_, i) =>
        Math.round(10_000 * Math.sin((2 * Math.PI * hz * i) / rate))
      )
    const mid = speakerEcho(tone(1_000), rate, { gainDb: -20, delayMs: 50 })
    const low = speakerEcho(tone(50), rate, { gainDb: -20, delayMs: 50 })

    // Silent until the delay is over.
    expect(rms(mid, 0, 0.05 * rate)).toBe(0)
    // 1 kHz passes at about −20 dB, reflections adding a little (a few dB at most).
    const level = 20 * Math.log10(rms(mid, 0.2 * rate) / rms(tone(1_000)))
    expect(level).toBeGreaterThan(-24)
    expect(level).toBeLessThan(-14)
    // 50 Hz is far below the speaker's low cut.
    expect(rms(low, 0.2 * rate)).toBeLessThan(rms(mid, 0.2 * rate) / 4)
  })
})

describe('roomNoise', () => {
  it('has the asked level and is the same for the same seed', () => {
    const noise = roomNoise(16_000, -60, 1)

    expect(20 * Math.log10(rms(noise) / 32_768)).toBeCloseTo(-60, 5)
    expect(roomNoise(16_000, -60, 1)).toEqual(noise)
    expect(roomNoise(16_000, -60, 2)).not.toEqual(noise)
    expect(roomNoise(0, -60, 1)).toEqual(new Float64Array(0))
  })
})
