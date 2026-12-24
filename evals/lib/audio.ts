// 16-bit mono PCM WAV handling for building the synthetic meetings' audio from `say` output.

export interface PcmAudio {
  sampleRate: number
  samples: Int16Array
}

/** A canonical 44-byte-header WAV file of 16-bit mono PCM. */
export function encodeWav(samples: Int16Array, sampleRate: number): Buffer {
  const dataBytes = samples.length * 2
  const wav = Buffer.alloc(44 + dataBytes)
  wav.write('RIFF', 0, 'ascii')
  wav.writeUInt32LE(36 + dataBytes, 4)
  wav.write('WAVE', 8, 'ascii')
  wav.write('fmt ', 12, 'ascii')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20) // PCM
  wav.writeUInt16LE(1, 22) // mono
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28) // byte rate
  wav.writeUInt16LE(2, 32) // block align
  wav.writeUInt16LE(16, 34) // bits per sample
  wav.write('data', 36, 'ascii')
  wav.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < samples.length; i++) wav.writeInt16LE(samples[i], 44 + i * 2)
  return wav
}

/** WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of the subformat GUID. */
const EXTENSIBLE = 0xfffe

/** The fmt chunk's format tag, looking inside the extensible format (afconvert writes it). */
function pcmFormat(wav: Buffer, body: number, size: number): number {
  const format = wav.readUInt16LE(body)
  return format === EXTENSIBLE && size >= 26 ? wav.readUInt16LE(body + 24) : format
}

/** Reads a 16-bit mono PCM WAV file (plain or extensible format), skipping chunks other than `fmt ` and `data`. */
export function decodeWav(wav: Buffer): PcmAudio {
  const unsupported = new Error('Expected a 16-bit mono PCM WAV file')
  if (
    wav.length < 12 ||
    wav.toString('ascii', 0, 4) !== 'RIFF' ||
    wav.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    throw unsupported
  }
  let sampleRate = 0
  for (let position = 12; position + 8 <= wav.length;) {
    const id = wav.toString('ascii', position, position + 4)
    const size = wav.readUInt32LE(position + 4)
    const body = position + 8
    if (id === 'fmt ') {
      const channels = wav.readUInt16LE(body + 2)
      const bits = wav.readUInt16LE(body + 14)
      if (pcmFormat(wav, body, size) !== 1 || channels !== 1 || bits !== 16) throw unsupported
      sampleRate = wav.readUInt32LE(body + 4)
    } else if (id === 'data' && sampleRate) {
      const samples = new Int16Array(Math.floor(size / 2))
      for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(body + i * 2)
      return { sampleRate, samples }
    }
    // Chunks are padded to an even size.
    position = body + size + (size % 2)
  }
  throw new Error('The WAV file has no data chunk after its format')
}

/**
 * Drops the quiet start and end of a clip (samples whose magnitude is at most `threshold`),
 * so a turn's timestamps mark where its speech starts and ends, not where `say` began writing.
 */
export function trimSilence(samples: Int16Array, threshold: number): Int16Array {
  const loud = (s: number): boolean => Math.abs(s) > threshold
  const start = samples.findIndex(loud)
  if (start < 0) return new Int16Array(0)
  const end = samples.findLastIndex(loud)
  return samples.slice(start, end + 1)
}

export interface TurnTiming {
  startMs: number
  endMs: number
}

export interface TurnLayout {
  /** Silence before the first turn. */
  leadingMs: number
  /** Silence after turn `afterTurn` (0-based), before the next one. */
  pauseMs: (afterTurn: number) => number
  /** Silence after the last turn. */
  trailingMs: number
}

/** Joins the turns' audio into one track with silence between them, and times each turn. */
export function layOutTurns(
  turns: Int16Array[],
  sampleRate: number,
  layout: TurnLayout
): { samples: Int16Array; timings: TurnTiming[] } {
  const samplesIn = (ms: number): number => Math.round((ms * sampleRate) / 1000)
  const msAt = (sample: number): number => Math.round((sample * 1000) / sampleRate)

  const starts: number[] = []
  let cursor = samplesIn(layout.leadingMs)
  turns.forEach((turn, i) => {
    starts.push(cursor)
    cursor += turn.length
    if (i < turns.length - 1) cursor += samplesIn(layout.pauseMs(i))
  })
  const samples = new Int16Array(cursor + samplesIn(layout.trailingMs))
  turns.forEach((turn, i) => samples.set(turn, starts[i]))

  return {
    samples,
    timings: turns.map((turn, i) => ({
      startMs: msAt(starts[i]),
      endMs: msAt(starts[i] + turn.length)
    }))
  }
}
