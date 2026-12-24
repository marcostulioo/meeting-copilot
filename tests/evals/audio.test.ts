import { describe, expect, it } from 'vitest'
import { decodeWav, encodeWav, layOutTurns, trimSilence } from '../../evals/lib/audio'

const RATE = 16_000

describe('encodeWav / decodeWav', () => {
  it('round-trips 16-bit mono samples', () => {
    const samples = Int16Array.from([0, 1, -1, 32767, -32768])
    expect(decodeWav(encodeWav(samples, RATE))).toEqual({ sampleRate: RATE, samples })
  })

  it('skips chunks other than fmt and data, as macOS writes them', () => {
    const plain = encodeWav(Int16Array.from([5, -5]), RATE)
    // An odd-sized "FLLR" chunk (padded to an even size) between fmt and data.
    const filler = Buffer.concat([Buffer.from('FLLR'), Buffer.from([3, 0, 0, 0]), Buffer.alloc(4)])
    const wav = Buffer.concat([plain.subarray(0, 36), filler, plain.subarray(36)])
    wav.writeUInt32LE(wav.length - 8, 4)
    expect(decodeWav(wav).samples).toEqual(Int16Array.from([5, -5]))
  })

  it('reads the extensible format afconvert writes when decoding to 16-bit PCM', () => {
    const plain = encodeWav(Int16Array.from([7, -7]), RATE)
    // A 40-byte fmt chunk: format 0xFFFE, then the extension with the PCM subformat GUID.
    const fmt = Buffer.alloc(8 + 40)
    fmt.write('fmt ', 0, 'ascii')
    fmt.writeUInt32LE(40, 4)
    plain.copy(fmt, 8, 20, 36)
    fmt.writeUInt16LE(0xfffe, 8)
    fmt.writeUInt16LE(22, 24) // extension size
    fmt.writeUInt16LE(16, 26) // valid bits
    fmt.writeUInt16LE(1, 32) // subformat: PCM
    Buffer.from('000000001000800000aa00389b71', 'hex').copy(fmt, 34)
    const wav = Buffer.concat([plain.subarray(0, 12), fmt, plain.subarray(36)])
    wav.writeUInt32LE(wav.length - 8, 4)

    expect(decodeWav(wav)).toEqual({ sampleRate: RATE, samples: Int16Array.from([7, -7]) })
  })

  it.each([
    ['is not a WAV file', () => Buffer.from('ID3 not a wav file at all, really')],
    [
      'is stereo',
      () => {
        const wav = encodeWav(Int16Array.from([1, 2]), RATE)
        wav.writeUInt16LE(2, 22)
        return wav
      }
    ],
    [
      'is not 16-bit PCM',
      () => {
        const wav = encodeWav(Int16Array.from([1, 2]), RATE)
        wav.writeUInt16LE(3, 20)
        return wav
      }
    ],
    ['has no data chunk', () => encodeWav(Int16Array.from([]), RATE).subarray(0, 36)]
  ])('rejects audio that %s', (_, makeWav) => {
    expect(() => decodeWav(makeWav())).toThrow(/16-bit mono PCM WAV|data chunk/)
  })
})

describe('trimSilence', () => {
  it('cuts quiet samples off both ends and keeps pauses inside the speech', () => {
    const samples = Int16Array.from([0, 3, -2, 900, 0, 0, -1200, 4, 0])
    expect(trimSilence(samples, 50)).toEqual(Int16Array.from([900, 0, 0, -1200]))
  })

  it('leaves nothing of a silent clip', () => {
    expect(trimSilence(Int16Array.from([0, 1, -1]), 50)).toEqual(new Int16Array(0))
  })
})

describe('layOutTurns', () => {
  it('places turns one after another with the given pauses and edges, and times each turn', () => {
    // Two 100 ms turns, 500 ms before, 300 ms between, 200 ms after.
    const first = new Int16Array(1600).fill(100)
    const second = new Int16Array(1600).fill(-100)
    const { samples, timings } = layOutTurns([first, second], RATE, {
      leadingMs: 500,
      pauseMs: () => 300,
      trailingMs: 200
    })

    expect(timings).toEqual([
      { startMs: 500, endMs: 600 },
      { startMs: 900, endMs: 1000 }
    ])
    expect(samples.length).toBe(1.2 * RATE)
    expect(samples.slice(8000, 9600)).toEqual(first)
    expect(samples.slice(14_400, 16_000)).toEqual(second)
    expect(samples.slice(9600, 14_400).every((s) => s === 0)).toBe(true)
  })

  it('asks for the pause after each turn but the last', () => {
    const turn = new Int16Array(160)
    const { timings } = layOutTurns([turn, turn, turn], RATE, {
      leadingMs: 0,
      pauseMs: (afterTurn) => [250, 700][afterTurn],
      trailingMs: 0
    })
    expect(timings.map((t) => t.startMs)).toEqual([0, 260, 970])
  })
})
