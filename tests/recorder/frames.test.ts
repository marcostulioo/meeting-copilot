import { describe, expect, test } from 'vitest'
import { toSamples } from '../../src/recorder/frames'

describe('a frame from the capture port', () => {
  test('is used as is when it arrives as an Int16Array', () => {
    const frame = new Int16Array([1, -2, 3])

    expect(toSamples(frame)).toBe(frame)
  })

  test('is read as 16-bit samples when it arrives as another view or a bare buffer', () => {
    const samples = new Int16Array([1, -2, 3, 4])

    expect(toSamples(new Uint8Array(samples.buffer))).toEqual(samples)
    expect(toSamples(new Uint8Array(samples.buffer, 2, 4))).toEqual(new Int16Array([-2, 3]))
    expect(toSamples(samples.buffer)).toEqual(samples)
  })

  test('is dropped when it is not audio, e.g. a transferred buffer that arrived as null', () => {
    expect(toSamples(null)).toBeUndefined()
    expect(toSamples({ samples: [1, 2] })).toBeUndefined()
    expect(toSamples(new Uint8Array(3))).toBeUndefined()
  })
})
