import { CHANNELS } from './live-recording'
import type { ChunkTranscription, TranscribedSegment } from './transcriber'
import type { Channel } from './types'

/** Live audio is 16 kHz mono 16-bit PCM: 16 samples per millisecond. */
const SAMPLES_PER_MS = 16
const samplesToMs = (samples: number): number => Math.round(samples / SAMPLES_PER_MS)

/**
 * Where a Channel's audio is cut into chunks (ticket 01's verdict: ~5 s, cut at a pause between
 * 3 and 10 s). Whisper pads every request to a 30 s window, so a longer chunk costs about the
 * same as a shorter one: chunks are as long as a natural pause allows, and short ones only add
 * requests. Cutting at a pause keeps words whole and gives Whisper whole phrases for context.
 */
const FRAME_MS = 30
const FRAME_SAMPLES = FRAME_MS * SAMPLES_PER_MS
/** No cut before this: shorter chunks lose context and drop words (ticket 01). */
const MIN_CHUNK_MS = 3_000
/** From here a short pause is enough to cut. */
const TARGET_CHUNK_MS = 5_000
/** Cut here even with no pause, at the quietest moment of the last `FORCED_CUT_WINDOW_MS`. */
const MAX_CHUNK_MS = 10_000
const FORCED_CUT_WINDOW_MS = 2_000
/** A pause long enough to end a sentence: cut once the chunk is past MIN_CHUNK_MS. */
const LONG_PAUSE_MS = 500
/** A breath between phrases: cut once the chunk is past TARGET_CHUNK_MS. */
const SHORT_PAUSE_MS = 200
/** A chunk with less sound than this is not sent: Whisper invents words on silence. */
const MIN_VOICED_MS = 300

/**
 * Pause detection by energy. A 30 ms frame is quiet when its RMS level is below both an absolute
 * floor and a margin over the Channel's noise floor, which follows the quietest frames: it drops
 * at once to a quieter frame and rises slowly (~2 dB/s) otherwise, so a noisy microphone gets a
 * higher threshold than the digital silence of system audio.
 */
const MIN_SPEECH_RMS = 300 // ≈ -40 dBFS
const SPEECH_OVER_NOISE = 3 // ≈ +10 dB
const NOISE_FLOOR_RISE_PER_FRAME = 10 ** (2 / 20 / (1000 / FRAME_MS))

/** A piece of one Channel's audio, from `startSample` on the Meeting's timeline. */
interface Chunk {
  channel: Channel
  startSample: number
  samples: Int16Array
  /** Whether it holds enough sound to be worth transcribing. */
  voiced: boolean
}

const rmsOf = (frame: Int16Array): number => {
  let sum = 0
  for (const sample of frame) sum += sample * sample
  return Math.sqrt(sum / frame.length)
}

/** Cuts one Channel's audio, as it arrives, into chunks that end at a pause. */
class SpeechChunker {
  private readonly buffer = new Int16Array((MAX_CHUNK_MS + FRAME_MS) * SAMPLES_PER_MS)
  private length = 0
  /** Where the buffer starts on the Meeting's timeline. */
  private startSample = 0
  /** Per complete frame in the buffer: its level and whether it is quiet. */
  private readonly frames: { rms: number; quiet: boolean }[] = []
  private noiseFloor = MIN_SPEECH_RMS / SPEECH_OVER_NOISE

  constructor(
    private readonly channel: Channel,
    private readonly onChunk: (chunk: Chunk) => void
  ) {}

  push(samples: Int16Array): void {
    let offset = 0
    while (offset < samples.length) {
      // Fill the frame in progress, then look at it once it is complete.
      const room = FRAME_SAMPLES - (this.length % FRAME_SAMPLES)
      const piece = samples.subarray(offset, offset + room)
      this.buffer.set(piece, this.length)
      this.length += piece.length
      offset += piece.length
      if (this.length % FRAME_SAMPLES === 0) this.frameCompleted()
    }
  }

  private frameCompleted(): void {
    const rms = rmsOf(this.buffer.subarray(this.length - FRAME_SAMPLES, this.length))
    const quiet = rms < Math.max(MIN_SPEECH_RMS, this.noiseFloor * SPEECH_OVER_NOISE)
    // Never 0, or it could not rise again after digital silence.
    this.noiseFloor = Math.max(1, Math.min(rms, this.noiseFloor * NOISE_FLOOR_RISE_PER_FRAME))
    this.frames.push({ rms, quiet })

    const chunkMs = this.frames.length * FRAME_MS
    const pauseMs = this.trailingQuietFrames() * FRAME_MS
    if (chunkMs >= MAX_CHUNK_MS) this.cut(this.quietestRecentFrame() + 1)
    else if (chunkMs >= TARGET_CHUNK_MS && pauseMs >= SHORT_PAUSE_MS) this.cut(this.frames.length)
    else if (chunkMs >= MIN_CHUNK_MS && pauseMs >= LONG_PAUSE_MS) this.cut(this.frames.length)
  }

  private trailingQuietFrames(): number {
    let count = 0
    while (count < this.frames.length && this.frames[this.frames.length - 1 - count].quiet) count++
    return count
  }

  private quietestRecentFrame(): number {
    const first = this.frames.length - Math.round(FORCED_CUT_WINDOW_MS / FRAME_MS)
    let quietest = first
    for (let i = first; i < this.frames.length; i++) {
      if (this.frames[i].rms < this.frames[quietest].rms) quietest = i
    }
    return quietest
  }

  /** Sends the first `frameCount` frames as a chunk and keeps the rest for the next one. */
  private cut(frameCount: number): void {
    const cutSamples = frameCount * FRAME_SAMPLES
    const cutFrames = this.frames.splice(0, frameCount)
    const voicedMs = cutFrames.filter((frame) => !frame.quiet).length * FRAME_MS
    this.onChunk({
      channel: this.channel,
      startSample: this.startSample,
      samples: this.buffer.slice(0, cutSamples),
      voiced: voicedMs >= MIN_VOICED_MS
    })
    this.buffer.copyWithin(0, cutSamples, this.length)
    this.length -= cutSamples
    this.startSample += cutSamples
  }
}

/**
 * At most this much of a Channel's audio waits to be transcribed. Requests go one at a time
 * and a Channel's waiting chunks go together in one request (up to Whisper's 30 s window), which
 * costs about as much as a single chunk; so transcription only falls this far behind when
 * whisper-server is busy elsewhere (e.g. a long import). Then the oldest audio is dropped: the
 * Provisional Transcript shows what is being said now, and the Final Transcript has it all.
 */
const MAX_WAITING_MS = 30_000
const MAX_WAITING_SAMPLES = MAX_WAITING_MS * SAMPLES_PER_MS

/** What came of transcribing a piece of a Channel's audio, with times on the Meeting's timeline. */
export interface ProvisionalUpdate {
  channel: Channel
  /** Text that finishes the word the Channel's last Segment ends with (see `ChunkTranscription`). */
  carried: ChunkTranscription['carried']
  segments: TranscribedSegment[]
}

export interface ProvisionalTranscriptionOptions {
  transcribe(samples: Int16Array, previousText: string): Promise<ChunkTranscription>
  onUpdate(update: ProvisionalUpdate): void
  onError(error: unknown): void
  /** Called with each request, so the caller can wait for it before closing. */
  track(work: Promise<void>): void
}

/**
 * The Provisional Transcript of a recording Meeting: cuts each Channel's audio into chunks at
 * pauses and transcribes them one request at a time, oldest first, so neither Channel starves
 * the other and whisper-server's own queue never holds more than one live request (the Final
 * Transcript, after stop, waits for at most that one).
 */
export class ProvisionalTranscription {
  private readonly chunkers: Map<Channel, SpeechChunker>
  private waiting: Chunk[] = []
  private busy = false
  private stopped = false
  /** Per Channel: where the last request's audio ended, and the text it ended with. */
  private readonly lastRequest = new Map<Channel, { endSample: number; text: string }>()

  constructor(private readonly options: ProvisionalTranscriptionOptions) {
    this.chunkers = new Map(
      CHANNELS.map((channel) => [channel, new SpeechChunker(channel, (chunk) => this.add(chunk))])
    )
  }

  /**
   * Audio as written to the Channel's recording, on the Meeting's timeline. Never throws: the
   * recording must go on whatever happens to its Provisional Transcript, which stops instead.
   */
  append(channel: Channel, samples: Int16Array): void {
    if (this.stopped) return
    try {
      this.chunkers.get(channel)!.push(samples)
    } catch (error) {
      this.stop()
      this.options.onError(error)
    }
  }

  /** Drops the audio not yet transcribed; a request in flight is ignored when it ends. */
  stop(): void {
    this.stopped = true
    this.waiting = []
  }

  private add(chunk: Chunk): void {
    if (!chunk.voiced) return
    this.waiting.push(chunk)
    this.dropOldestBeyondLimit(chunk.channel)
    this.next()
  }

  private dropOldestBeyondLimit(channel: Channel): void {
    const ofChannel = this.waiting.filter((chunk) => chunk.channel === channel)
    let waitingSamples = ofChannel.reduce((total, chunk) => total + chunk.samples.length, 0)
    for (const oldest of ofChannel) {
      if (waitingSamples <= MAX_WAITING_SAMPLES) break
      this.waiting.splice(this.waiting.indexOf(oldest), 1)
      waitingSamples -= oldest.samples.length
    }
  }

  /** The oldest waiting chunk, with the same Channel's chunks right after it. */
  private takeRequest(): { channel: Channel; startSample: number; samples: Int16Array } {
    const first = this.waiting.shift()!
    const taken = [first]
    let endSample = first.startSample + first.samples.length
    for (const chunk of [...this.waiting]) {
      if (chunk.channel !== first.channel) continue
      if (chunk.startSample !== endSample) break
      taken.push(chunk)
      this.waiting.splice(this.waiting.indexOf(chunk), 1)
      endSample += chunk.samples.length
    }
    const samples = new Int16Array(endSample - first.startSample)
    for (const chunk of taken) samples.set(chunk.samples, chunk.startSample - first.startSample)
    return { channel: first.channel, startSample: first.startSample, samples }
  }

  private next(): void {
    if (this.busy || this.stopped || this.waiting.length === 0) return
    const { channel, startSample, samples } = this.takeRequest()
    const endSample = startSample + samples.length
    const last = this.lastRequest.get(channel)
    // A word can only be split with the audio right before this one.
    const previousText = last?.endSample === startSample ? last.text : ''
    this.busy = true
    const work = this.options
      .transcribe(samples, previousText)
      .then((result) => {
        if (this.stopped) return
        this.lastRequest.set(channel, { endSample, text: result.lastText })
        const offsetMs = samplesToMs(startSample)
        this.options.onUpdate({
          channel,
          carried: result.carried && {
            text: result.carried.text,
            endMs: result.carried.endMs === null ? null : result.carried.endMs + offsetMs
          },
          segments: result.segments.map((s) => ({
            ...s,
            startMs: s.startMs + offsetMs,
            endMs: s.endMs + offsetMs
          }))
        })
      })
      .catch((error: unknown) => {
        this.lastRequest.delete(channel)
        if (!this.stopped) this.options.onError(error)
      })
      .finally(() => {
        this.busy = false
        this.next()
      })
    this.options.track(work)
  }
}
