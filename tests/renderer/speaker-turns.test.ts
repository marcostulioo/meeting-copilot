import { describe, expect, test } from 'vitest'
import type { Segment } from '../../src/engine/types'
import { bandOf, speakerTurns } from '../../src/renderer/src/speaker-turns'

const segment = (id: number, speaker: string | null, startMs: number, endMs: number): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs,
  text: `segment ${id}`
})

describe('Speaker turns', () => {
  test('joins a Speaker’s Segments with short pauses into one turn, in time order', () => {
    expect(
      speakerTurns([
        segment(3, 'Ana', 9_000, 12_000),
        segment(1, 'Me', 0, 3_000),
        segment(2, 'Me', 4_000, 8_000)
      ])
    ).toEqual([
      { speaker: 'Me', startMs: 0, endMs: 8_000 },
      { speaker: 'Ana', startMs: 9_000, endMs: 12_000 }
    ])
  })

  test('a long pause starts another turn of the same Speaker', () => {
    expect(
      speakerTurns([segment(1, 'Me', 0, 1_000), segment(2, 'Me', 10_000, 11_000)])
    ).toHaveLength(2)
  })

  test('leaves out Segments with no Speaker', () => {
    expect(speakerTurns([segment(1, null, 0, 1_000)])).toEqual([])
  })

  test('places a turn on the ribbon as percentages of its length', () => {
    expect(bandOf({ speaker: 'Me', startMs: 2_500, endMs: 5_000 }, 10_000)).toEqual({
      left: 25,
      width: 25
    })
    expect(bandOf({ speaker: 'Me', startMs: 9_000, endMs: 12_000 }, 10_000)).toEqual({
      left: 90,
      width: 10
    })
    expect(bandOf({ speaker: 'Me', startMs: 0, endMs: 0 }, 0)).toEqual({ left: 0, width: 0 })
  })
})
