import { describe, expect, test } from 'vitest'
import { markedMoments } from '../../src/engine'

describe('marked moments', () => {
  test('reads each "★ Marked at" line of the User Notes, with what the User wrote after it', () => {
    expect(
      markedMoments(
        '★ Marked at 0:05\nplain line\n  ★ Marked at 12:34 — pricing\n★ Marked at 1:02:03\nnot ★ Marked at 0:01'
      )
    ).toEqual([
      { atMs: 5_000, note: '' },
      { atMs: 754_000, note: 'pricing' },
      { atMs: 3_723_000, note: '' }
    ])
  })

  test('none in notes without marks', () => {
    expect(markedMoments('')).toEqual([])
    expect(markedMoments('Marked at 0:10')).toEqual([])
  })
})
