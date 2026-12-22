import { describe, expect, it } from 'vitest'
import { maximumWeightMatching } from '../../evals/lib/matching'

const total = (weights: number[][], pairs: [number, number][]): number =>
  pairs.reduce((sum, [r, c]) => sum + weights[r][c], 0)

/** Every way to pair rows with distinct columns (or with none), for small matrices. */
function bestByBruteForce(weights: number[][], row = 0, used = new Set<number>()): number {
  if (row === weights.length) return 0
  let best = bestByBruteForce(weights, row + 1, used)
  weights[row].forEach((weight, column) => {
    if (used.has(column)) return
    used.add(column)
    best = Math.max(best, weight + bestByBruteForce(weights, row + 1, used))
    used.delete(column)
  })
  return best
}

describe('maximumWeightMatching', () => {
  it('pairs each row with a different column, the greedy choice not always being best', () => {
    // Greedy takes 9 (row 0, col 0) and then 1; the best is 8 + 7.
    const weights = [
      [9, 8],
      [7, 1]
    ]
    expect(maximumWeightMatching(weights).sort()).toEqual([
      [0, 1],
      [1, 0]
    ])
  })

  it('leaves the extra rows or columns of a rectangular matrix unpaired', () => {
    expect(maximumWeightMatching([[1, 5, 2]])).toEqual([[0, 1]])
    expect(maximumWeightMatching([[1], [5], [2]])).toEqual([[1, 0]])
    expect(maximumWeightMatching([])).toEqual([])
  })

  it('never pairs voices that never speak together', () => {
    expect(
      maximumWeightMatching([
        [4, 0],
        [3, 0]
      ])
    ).toEqual([[0, 0]])
  })

  it('finds the best total on random matrices, like trying every pairing', () => {
    let seed = 7
    const random = (): number => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647
    for (let trial = 0; trial < 200; trial++) {
      const rows = 1 + Math.floor(random() * 5)
      const columns = 1 + Math.floor(random() * 6)
      const weights = Array.from({ length: rows }, () =>
        Array.from({ length: columns }, () => Math.floor(random() * 10))
      )
      const pairs = maximumWeightMatching(weights)
      expect(new Set(pairs.map(([r]) => r)).size).toBe(pairs.length)
      expect(new Set(pairs.map(([, c]) => c)).size).toBe(pairs.length)
      expect(total(weights, pairs)).toBe(bestByBruteForce(weights))
    }
  })
})
