import { describe, expect, it } from 'vitest'
import { countWordErrors, sumWordErrors, wordErrorRate } from '../../evals/lib/wer'

const words = (text: string): string[] => text.split(' ').filter(Boolean)

describe('countWordErrors', () => {
  it('finds no errors when the hypothesis matches the reference', () => {
    expect(
      countWordErrors(words('o deploy fica para sexta'), words('o deploy fica para sexta'))
    ).toEqual({
      referenceWords: 5,
      substitutions: 0,
      deletions: 0,
      insertions: 0
    })
  })

  it('counts a word heard as another word as one substitution', () => {
    expect(
      countWordErrors(words('o deploy fica para sexta'), words('o debug fica para sexta'))
    ).toEqual({
      referenceWords: 5,
      substitutions: 1,
      deletions: 0,
      insertions: 0
    })
  })

  it('counts a missed word as a deletion and an extra word as an insertion', () => {
    // Worked by hand: "fica" was dropped and "então" was added at the end.
    expect(
      countWordErrors(words('o deploy fica para sexta'), words('o deploy para sexta então'))
    ).toEqual({
      referenceWords: 5,
      substitutions: 0,
      deletions: 1,
      insertions: 1
    })
  })
})

describe('wordErrorRate', () => {
  it('divides every edit by the number of reference words', () => {
    expect(
      wordErrorRate({ referenceWords: 8, substitutions: 1, deletions: 2, insertions: 1 })
    ).toBe(0.5)
  })

  it('can exceed 100% when the hypothesis adds many words', () => {
    expect(wordErrorRate(countWordErrors(words('sim'), words('acho que sim então')))).toBe(3)
  })

  it('is zero for an empty reference heard as silence', () => {
    expect(wordErrorRate(countWordErrors([], []))).toBe(0)
  })

  it('refuses an empty reference with words in the hypothesis, where the rate has no meaning', () => {
    expect(() => wordErrorRate(countWordErrors([], words('olá')))).toThrow(/empty reference/)
  })
})

describe('sumWordErrors', () => {
  it('weights each clip by its length, unlike an average of per-clip rates', () => {
    // A 2-word clip with 1 error (50%) and an 8-word clip with none (0%):
    // the corpus has 1 error in 10 words (10%), not the 25% a mean of rates would give.
    const total = sumWordErrors([
      { referenceWords: 2, substitutions: 1, deletions: 0, insertions: 0 },
      { referenceWords: 8, substitutions: 0, deletions: 0, insertions: 0 }
    ])
    expect(total).toEqual({ referenceWords: 10, substitutions: 1, deletions: 0, insertions: 0 })
    expect(wordErrorRate(total)).toBe(0.1)
  })
})
