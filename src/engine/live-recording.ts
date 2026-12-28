import { closeSync, openSync, readSync, writeSync } from 'node:fs'
import { open } from 'node:fs/promises'
import type { Channel } from './types'

/** Live audio arrives as 16 kHz mono 16-bit PCM, the format whisper-server expects. */
export const LIVE_SAMPLE_RATE = 16_000
const BYTES_PER_SAMPLE = 2
const BYTE_RATE = LIVE_SAMPLE_RATE * BYTES_PER_SAMPLE
const HEADER_BYTES = 44
const durationOf = (dataBytes: number): number => Math.round((dataBytes / BYTE_RATE) * 1000)
/** How long a Channel may deliver only zeros before the Channel silent warning. */
const SILENCE_WARNING_MS = 5_000
const SILENCE_WARNING_SAMPLES = (SILENCE_WARNING_MS * LIVE_SAMPLE_RATE) / 1000
/**
 * How far behind the other Channel a Channel's first frame may be and still count as starting
 * with the Meeting: frames of the two Channels arrive interleaved with some jitter (~100 ms
 * frames), which must not shift a Channel's timeline.
 */
const LATE_START_TOLERANCE_SAMPLES = LIVE_SAMPLE_RATE

/** A canonical 44-byte WAV header for 16 kHz mono 16-bit PCM with `dataBytes` of audio. */
export function wavHeader(dataBytes: number): Buffer {
  const header = Buffer.alloc(HEADER_BYTES)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16) // fmt chunk size
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(LIVE_SAMPLE_RATE, 24)
  header.writeUInt32LE(BYTE_RATE, 28)
  header.writeUInt16LE(BYTES_PER_SAMPLE, 32) // block align
  header.writeUInt16LE(16, 34) // bits per sample
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(dataBytes, 40)
  return header
}

/**
 * The samples' bytes as WAV stores them (little-endian). An Int16Array uses the CPU's byte
 * order, which is little-endian on Apple Silicon, the only platform the app supports.
 */
export const littleEndianBytes = (samples: Int16Array): Buffer =>
  Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)

/**
 * A WAV file written while it grows. Every append writes the samples and then patches the
 * RIFF and data sizes in the header, with synchronous writes: once `append` returns, the file
 * on disk is a complete, valid WAV holding every sample so far, so a crash (even a SIGKILL)
 * loses at most the frame being written. Synchronous writes of ~3 KB frames to the page cache
 * take microseconds, and they keep the data and its header in order without a write queue.
 */
class WavFileWriter {
  private readonly fd: number
  private dataBytes = 0

  constructor(readonly path: string) {
    this.fd = openSync(path, 'w')
    writeSync(this.fd, wavHeader(0))
  }

  get durationMs(): number {
    return durationOf(this.dataBytes)
  }

  append(samples: Int16Array): void {
    const bytes = littleEndianBytes(samples)
    writeSync(this.fd, bytes, 0, bytes.length, HEADER_BYTES + this.dataBytes)
    this.dataBytes += bytes.length
    const size = Buffer.alloc(4)
    size.writeUInt32LE(36 + this.dataBytes)
    writeSync(this.fd, size, 0, 4, 4)
    size.writeUInt32LE(this.dataBytes)
    writeSync(this.fd, size, 0, 4, 40)
  }

  close(): void {
    closeSync(this.fd)
  }
}

interface ChannelState {
  /** Created with the Channel's first frame. */
  file: WavFileWriter | undefined
  /** Samples on the Meeting's timeline so far, including the silence a late start is padded with. */
  samples: number
  /** Whether any sample so far was not zero. */
  hasSound: boolean
  /** Zero samples at the end of what was recorded so far. */
  trailingZeros: number
  /** Set once the current silent stretch was reported, so it is reported once. */
  warned: boolean
}

/** One Channel's audio once recording ended. */
export interface RecordedChannel {
  channel: Channel
  path: string
  durationMs: number
  /** False when the Channel delivered only zeros: there is nothing to transcribe. */
  hasSound: boolean
}

export const CHANNELS: Channel[] = ['microphone', 'system']

/** How much of a recorded file is read at a time when looking for sound. */
const SCAN_CHUNK_BYTES = 64 * 1024

/**
 * How long the recording in a Channel's WAV file is, from its header: no decoding, so it is
 * cheap enough to run for every interrupted Meeting when the engine starts. 0 for a Channel
 * that recorded nothing (no file, or no header yet).
 */
export function recordedDurationMs(path: string): number {
  let fd: number
  try {
    fd = openSync(path, 'r')
  } catch {
    return 0
  }
  try {
    const header = Buffer.alloc(HEADER_BYTES)
    return readSync(fd, header, 0, HEADER_BYTES, 0) < HEADER_BYTES
      ? 0
      : durationOf(header.readUInt32LE(40))
  } finally {
    closeSync(fd)
  }
}

/**
 * Reads back a Channel's WAV file that a recording left on disk, e.g. after Meeting Copilot
 * quit while recording. The header holds the size of every sample appended so far (see
 * WavFileWriter), so it says how long the Channel is. Resolves undefined when the Channel
 * recorded nothing: no file, or one that crashed before its header was written.
 */
export async function readRecordedChannel(
  channel: Channel,
  path: string
): Promise<RecordedChannel | undefined> {
  const file = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (!file) return undefined
  try {
    const header = Buffer.alloc(HEADER_BYTES)
    const { bytesRead } = await file.read(header, 0, HEADER_BYTES, 0)
    if (bytesRead < HEADER_BYTES) return undefined
    const dataBytes = header.readUInt32LE(40)
    // A sample has sound when either of its bytes is not zero; stop at the first one.
    let hasSound = false
    const chunk = Buffer.alloc(SCAN_CHUNK_BYTES)
    for (let offset = 0; offset < dataBytes && !hasSound; offset += SCAN_CHUNK_BYTES) {
      const length = Math.min(SCAN_CHUNK_BYTES, dataBytes - offset)
      const { bytesRead: read } = await file.read(chunk, 0, length, HEADER_BYTES + offset)
      if (read === 0) break
      hasSound = chunk.subarray(0, read).some((byte) => byte !== 0)
    }
    return { channel, path, durationMs: durationOf(dataBytes), hasSound }
  } finally {
    await file.close()
  }
}

/**
 * The audio of a live Meeting while it records: one growing WAV file per Channel and the
 * Channel silent check. Both run on audio time (samples), not the clock, so they don't depend
 * on when frames happen to arrive.
 *
 * Both files share the Meeting's timeline: a Channel's file is created with its first frame
 * and, when that frame comes more than a second after the other Channel started, padded with
 * silence up to where the other Channel already is, so a Channel whose capture started late
 * keeps its speech at the right time when the Channels are merged.
 */
export class LiveRecording {
  private readonly channels = new Map<Channel, ChannelState>(
    CHANNELS.map((channel) => [
      channel,
      { file: undefined, samples: 0, hasSound: false, trailingZeros: 0, warned: false }
    ])
  )

  constructor(
    private readonly pathOf: (channel: Channel) => string,
    private readonly onSilent: (channel: Channel) => void,
    /** Every sample written to a Channel, padding included: the Channel on the Meeting's timeline. */
    private readonly onWritten: (channel: Channel, samples: Int16Array) => void = () => {}
  ) {}

  append(channel: Channel, samples: Int16Array): void {
    const state = this.channels.get(channel)!
    if (!state.file) {
      state.file = new WavFileWriter(this.pathOf(channel))
      const late = this.furthestSamples()
      if (late > LATE_START_TOLERANCE_SAMPLES) this.write(channel, state, new Int16Array(late))
    }
    this.write(channel, state, samples)
    this.warnSilentChannels()
  }

  /** How far the Meeting's timeline has got: the audio of the Channel furthest ahead, in ms. */
  get durationMs(): number {
    return Math.round((this.furthestSamples() / LIVE_SAMPLE_RATE) * 1000)
  }

  /** Closes the files, which stay on disk, and describes what each Channel recorded. */
  finish(): RecordedChannel[] {
    return [...this.channels].flatMap(([channel, { file, hasSound }]) => {
      if (!file) return []
      file.close()
      return [{ channel, path: file.path, durationMs: file.durationMs, hasSound }]
    })
  }

  private write(channel: Channel, state: ChannelState, samples: Int16Array): void {
    state.file!.append(samples)
    this.onWritten(channel, samples)
    state.samples += samples.length
    const lastSound = samples.findLastIndex((sample) => sample !== 0)
    if (lastSound >= 0) {
      state.hasSound = true
      state.trailingZeros = samples.length - 1 - lastSound
      state.warned = false
    } else {
      state.trailingZeros += samples.length
    }
  }

  private furthestSamples(): number {
    return Math.max(...[...this.channels.values()].map((state) => state.samples))
  }

  /**
   * A Channel is silent for as long as it delivered only zeros, plus however far it lags
   * behind the other Channel (it delivered no frames at all: a capture that ended or never
   * started).
   */
  private warnSilentChannels(): void {
    const furthest = this.furthestSamples()
    for (const [channel, state] of this.channels) {
      const silentSamples = state.trailingZeros + (furthest - state.samples)
      if (silentSamples >= SILENCE_WARNING_SAMPLES && !state.warned) {
        state.warned = true
        this.onSilent(channel)
      }
    }
  }
}
