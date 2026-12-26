import { describe, expect, test } from 'vitest'
import { tokenBatches } from '../../src/engine/token-batches'

describe('tokenBatches', () => {
  test('groups texts of similar length so each padded batch stays within the token budget', () => {
    // Lengths in tokens; a batch costs its size times its longest text.
    expect(tokenBatches([10, 300, 12, 250, 11, 9], 600)).toEqual([
      [5, 0, 4, 2],
      [3, 1]
    ])
  })

  test('gives a text longer than the budget a batch of its own', () => {
    expect(tokenBatches([700, 5], 600)).toEqual([[1], [0]])
  })

  test('has no batches for no texts', () => {
    expect(tokenBatches([], 600)).toEqual([])
  })
})
