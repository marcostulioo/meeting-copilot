import { describe, expect, test } from 'vitest'
import { FRAME_SAMPLES, Pcm16kFramer } from '../../src/renderer/src/capture/resampler'

/** Feeds `seconds` of input in 128-sample render quanta, as an AudioWorklet receives it. */
function feed(framer: Pcm16kFramer, channels: ((i: number) => number)[], samples: number): void {
  for (let start = 0; start < samples; start += 128) {
    const length = Math.min(128, samples - start)
    framer.push(channels.map((at) => Float32Array.from({ length }, (_, i) => at(start + i))))
  }
}

function framesFrom(inputRate: number) {
  const frames: Int16Array[] = []
  const framer = new Pcm16kFramer(inputRate, (frame) => frames.push(frame))
  return { framer, frames }
}

describe('the 16 kHz framer', () => {
  test('turns one second of 48 kHz audio into ten 100 ms frames of 16 kHz samples', () => {
    const { framer, frames } = framesFrom(48_000)

    feed(framer, [() => 0.5], 48_000)

    expect(FRAME_SAMPLES).toBe(1_600)
    expect(frames).toHaveLength(10)
    expect(frames.every((frame) => frame.length === 1_600)).toBe(true)
    expect(frames[0][0]).toBe(Math.round(0.5 * 0x7fff))
  })

  test('resamples rates that are not a multiple of 16 kHz at the right pace', () => {
    const { framer, frames } = framesFrom(44_100)

    feed(framer, [() => 0.1], 44_100 * 2)

    // Two seconds make 32 000 samples: 20 frames, give or take the one still filling.
    expect(frames.length).toBeGreaterThanOrEqual(19)
    expect(frames.length).toBeLessThanOrEqual(20)
  })

  test('keeps digital silence exactly zero, so the Channel silent warning can see it', () => {
    const { framer, frames } = framesFrom(48_000)

    feed(framer, [() => 0, () => -0], 4_800)

    expect(frames).toHaveLength(1)
    expect(frames[0].every((sample) => Object.is(sample, 0))).toBe(true)
  })

  test('downmixes stereo to mono by averaging the channels', () => {
    const { framer, frames } = framesFrom(48_000)

    feed(framer, [() => 0.5, () => -0.25], 4_800)

    expect(frames[0][10]).toBe(Math.round(0.125 * 0x7fff))
  })

  test('averages each output sample over its input span (a crude low-pass)', () => {
    const { framer, frames } = framesFrom(48_000)

    // Alternating +1/-1 at 48 kHz is far above what 16 kHz can carry; three-sample averages
    // bring it down to a third of full scale.
    feed(framer, [(i) => (i % 2 === 0 ? 1 : -1)], 4_800)

    expect(Math.max(...frames[0].map(Math.abs))).toBeLessThanOrEqual(Math.ceil(0x8000 / 3))
  })

  test('clips samples beyond full scale', () => {
    const { framer, frames } = framesFrom(48_000)

    feed(framer, [() => 2], 2_400)
    feed(framer, [() => -2], 2_400)

    expect(frames[0][0]).toBe(0x7fff)
    expect(frames[0][1_599]).toBe(-0x8000)
  })

  test('hands out a new array for every frame, since frames are posted as copies', () => {
    const { framer, frames } = framesFrom(48_000)

    feed(framer, [() => 0.5], 9_600)

    expect(frames[0]).not.toBe(frames[1])
  })

  test('ignores a render quantum with no input channels', () => {
    const { framer, frames } = framesFrom(48_000)

    framer.push([])

    expect(frames).toEqual([])
  })
})
