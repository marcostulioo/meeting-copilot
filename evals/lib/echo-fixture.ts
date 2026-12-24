// Builds the two Channels of a live Meeting from a synthetic meeting, as if its first Speaker
// were the User on a call played through the Mac's speakers: the microphone gets the User's own
// turns, what the User says over the others, room noise and an echo of the system audio
// (attenuated, delayed, filtered like a small speaker in a small room); the system audio gets
// everyone else.
import type { MeetingGroundTruth } from './ground-truth'

/** What the User says over another Speaker's turn (see evals/datasets/echo/overlaps.json). */
export interface Overlap {
  /** 1-based position, in the meeting's turns, of the turn talked over. */
  turn: number
  /** How far into that turn the User starts. */
  offsetMs: number
  text: string
}

export interface OverlapsFile {
  schemaVersion: 1
  meetings: Record<string, Overlap[]>
}

/** How the call reaches the microphone. */
export interface EchoScenario {
  name: string
  /** null: headphones, nothing of the call reaches the microphone. */
  echo: { gainDb: number; delayMs: number } | null
  /** RMS level of the room noise on the microphone, in dB below full scale. */
  noiseDbfs: number
}

/** Who said what when on the microphone: the User's turns and overlaps, in time order. */
export interface UserSpeech {
  startMs: number
  endMs: number
  text: string
  /** Said while another Speaker was talking. */
  overlap: boolean
}

/** What another Speaker says when: the turns on the system audio. */
export interface OthersSpeech {
  startMs: number
  endMs: number
  text: string
}

export interface EchoMeeting {
  microphone: Int16Array
  system: Int16Array
  userSpeech: UserSpeech[]
  othersSpeech: OthersSpeech[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Validates overlaps.json, so a typo fails the eval before any audio is built. */
export function parseOverlaps(value: unknown): OverlapsFile {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.meetings)) {
    throw new Error('overlaps.json must have schemaVersion 1 and a "meetings" object')
  }
  const meetings: Record<string, Overlap[]> = {}
  for (const [id, list] of Object.entries(value.meetings)) {
    if (!Array.isArray(list)) throw new Error(`overlaps.json: "${id}" must be a list`)
    meetings[id] = list.map((item, i) => {
      const where = `overlaps.json: ${id} #${i + 1}`
      if (!isRecord(item)) throw new Error(`${where} must be an object`)
      const { turn, offsetMs, text } = item
      if (!Number.isInteger(turn) || (turn as number) < 1) {
        throw new Error(`${where}: turn must be a 1-based position`)
      }
      if (typeof offsetMs !== 'number' || offsetMs < 0) {
        throw new Error(`${where}: offsetMs must be a number of ms from the turn's start`)
      }
      if (typeof text !== 'string' || text.trim() === '') {
        throw new Error(`${where}: text cannot be blank`)
      }
      return { turn: turn as number, offsetMs, text }
    })
  }
  return { schemaVersion: 1, meetings }
}

/** The Speaker who plays the User: the first one of the meeting. */
export const userOf = (truth: MeetingGroundTruth): string => truth.speakers[0].id

const samplesIn = (ms: number, sampleRate: number): number => Math.round((ms * sampleRate) / 1000)
const msAt = (sample: number, sampleRate: number): number =>
  Math.round((sample * 1000) / sampleRate)

/**
 * A biquad filter (Robert Bristow-Johnson's cookbook), Q = 1/√2: a second-order Butterworth.
 * Works in floating point; the caller converts back to 16 bits.
 */
function biquad(
  input: Float64Array,
  kind: 'lowpass' | 'highpass',
  cutoffHz: number,
  sampleRate: number
): Float64Array {
  const w0 = (2 * Math.PI * cutoffHz) / sampleRate
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2)
  const cos = Math.cos(w0)
  const b1 = kind === 'lowpass' ? 1 - cos : -(1 + cos)
  const b0 = Math.abs(b1) / 2
  const a0 = 1 + alpha
  const [nb0, nb1, nb2] = [b0 / a0, b1 / a0, b0 / a0]
  const [na1, na2] = [(-2 * cos) / a0, (1 - alpha) / a0]
  const output = new Float64Array(input.length)
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  for (let i = 0; i < input.length; i++) {
    const x = input[i]
    const y = nb0 * x + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2
    ;[x2, x1, y2, y1] = [x1, x, y1, y]
    output[i] = y
  }
  return output
}

/**
 * A small room: the direct sound plus three early reflections, quieter and later each time
 * (−6, −10 and −15 dB). Scaled so they add up to the energy of the direct sound alone, so the
 * scenario's gain is the echo's level.
 */
const ROOM = [
  { ms: 0, gain: 1 },
  { ms: 9, gain: 0.5 },
  { ms: 21, gain: 0.3 },
  { ms: 37, gain: 0.18 }
]
const ROOM_ENERGY = Math.sqrt(ROOM.reduce((sum, r) => sum + r.gain * r.gain, 0))
const REFLECTIONS = ROOM.map((r) => ({ ms: r.ms, gain: r.gain / ROOM_ENERGY }))
/** A laptop speaker plays little below 200 Hz, and the room and the mic dull the highs. */
const SPEAKER_LOW_CUT_HZ = 200
const ROOM_HIGH_CUT_HZ = 5_000

/**
 * What the microphone hears of `system` played on the speakers: band-limited, with early
 * reflections, `delayMs` late and `gainDb` quieter. Same length as `system`.
 */
export function speakerEcho(
  system: Int16Array,
  sampleRate: number,
  echo: { gainDb: number; delayMs: number }
): Float64Array {
  const band = biquad(
    biquad(Float64Array.from(system), 'highpass', SPEAKER_LOW_CUT_HZ, sampleRate),
    'lowpass',
    ROOM_HIGH_CUT_HZ,
    sampleRate
  )
  const gain = 10 ** (echo.gainDb / 20)
  const out = new Float64Array(system.length)
  for (const reflection of REFLECTIONS) {
    const shift = samplesIn(echo.delayMs + reflection.ms, sampleRate)
    for (let i = shift; i < out.length; i++) out[i] += band[i - shift] * gain * reflection.gain
  }
  return out
}

/** Mulberry32: a small seeded generator, so the same fixture comes out on every run. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Room noise (low-passed white noise, a steady hiss and hum) at an RMS of `levelDbfs`. */
export function roomNoise(length: number, levelDbfs: number, seed: number): Float64Array {
  const random = seededRandom(seed)
  const noise = new Float64Array(length)
  let previous = 0
  let sumSquares = 0
  for (let i = 0; i < length; i++) {
    previous = 0.9 * previous + 0.1 * (random() * 2 - 1)
    noise[i] = previous
    sumSquares += previous * previous
  }
  const rms = Math.sqrt(sumSquares / Math.max(1, length))
  const scale = rms === 0 ? 0 : (32_768 * 10 ** (levelDbfs / 20)) / rms
  for (let i = 0; i < length; i++) noise[i] *= scale
  return noise
}

const toInt16 = (samples: Float64Array): Int16Array =>
  Int16Array.from(samples, (s) => Math.max(-32_768, Math.min(32_767, Math.round(s))))

/**
 * The two Channels of the meeting with its first Speaker as the User. `overlapClips` are the
 * User's voiced overlaps (same order as `overlaps`), at the meeting's sample rate.
 */
export function buildEchoMeeting(
  meeting: Int16Array,
  sampleRate: number,
  truth: MeetingGroundTruth,
  overlaps: Overlap[],
  overlapClips: Int16Array[],
  scenario: EchoScenario
): EchoMeeting {
  const user = userOf(truth)
  const system = Int16Array.from(meeting)
  const microphone = new Float64Array(meeting.length)
  const userSpeech: UserSpeech[] = []

  const othersSpeech = truth.turns
    .filter((turn) => turn.speaker !== user)
    .map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
  for (const turn of truth.turns) {
    if (turn.speaker !== user) continue
    const start = samplesIn(turn.startMs, sampleRate)
    const end = Math.min(meeting.length, samplesIn(turn.endMs, sampleRate))
    for (let i = start; i < end; i++) microphone[i] = meeting[i]
    system.fill(0, start, end)
    userSpeech.push({ startMs: turn.startMs, endMs: turn.endMs, text: turn.text, overlap: false })
  }

  overlaps.forEach((overlap, i) => {
    const turn = truth.turns[overlap.turn - 1]
    if (!turn) throw new Error(`${truth.id} has no turn ${overlap.turn}`)
    if (turn.speaker === user) {
      throw new Error(
        `${truth.id}: turn ${overlap.turn} is the User's own; overlap another Speaker`
      )
    }
    const start = samplesIn(turn.startMs + overlap.offsetMs, sampleRate)
    const clip = overlapClips[i]
    if (start + clip.length > meeting.length) {
      throw new Error(
        `${truth.id}: the overlap at turn ${overlap.turn} runs past the meeting's end`
      )
    }
    for (let j = 0; j < clip.length; j++) microphone[start + j] += clip[j]
    userSpeech.push({
      startMs: msAt(start, sampleRate),
      endMs: msAt(start + clip.length, sampleRate),
      text: overlap.text,
      overlap: true
    })
  })

  if (scenario.echo) {
    const echo = speakerEcho(system, sampleRate, scenario.echo)
    for (let i = 0; i < microphone.length; i++) microphone[i] += echo[i]
  }
  const seed = [...truth.id].reduce((hash, c) => Math.imul(hash, 31) + c.charCodeAt(0), 7)
  const noise = roomNoise(microphone.length, scenario.noiseDbfs, seed)
  for (let i = 0; i < microphone.length; i++) microphone[i] += noise[i]

  userSpeech.sort((a, b) => a.startMs - b.startMs)
  return { microphone: toInt16(microphone), system, userSpeech, othersSpeech }
}
