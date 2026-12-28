import { describe, expect, test } from 'vitest'
import { groupTurns, type Segment } from '../../src/engine'

const segment = (
  id: number,
  speaker: string | null,
  startMs: number,
  endMs = startMs + 3_000
): Segment => ({ id, channel: null, speaker, startMs, endMs, text: `s${id}` })

describe('grouping a Final Transcript into Turns', () => {
  test('consecutive Segments of one Speaker make one Turn, starting at its first Segment', () => {
    const turns = groupTurns([
      segment(1, 'Ana', 0),
      segment(2, 'Ana', 3_000),
      segment(3, 'Bruno', 6_000),
      segment(4, 'Ana', 9_000)
    ])

    expect(turns.map((t) => [t.speaker, t.startMs, t.segments.map((s) => s.id)])).toEqual([
      ['Ana', 0, [1, 2]],
      ['Bruno', 6_000, [3]],
      ['Ana', 9_000, [4]]
    ])
  })

  test('a long Turn is cut about every minute, so each paragraph keeps a useful time', () => {
    const turns = groupTurns([
      segment(1, 'Ana', 0),
      segment(2, 'Ana', 30_000),
      segment(3, 'Ana', 60_000),
      segment(4, 'Ana', 61_000)
    ])

    expect(turns.map((t) => t.segments.map((s) => s.id))).toEqual([
      [1, 2],
      [3, 4]
    ])
  })

  test('Segments with no known Speaker group together, apart from named ones', () => {
    const turns = groupTurns([
      segment(1, null, 0),
      segment(2, null, 1_000),
      segment(3, 'Ana', 2_000)
    ])

    expect(turns.map((t) => [t.speaker, t.segments.length])).toEqual([
      [null, 2],
      ['Ana', 1]
    ])
  })

  test('an empty transcript has no Turns', () => {
    expect(groupTurns([])).toEqual([])
  })
})
