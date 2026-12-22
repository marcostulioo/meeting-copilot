/** How a hypothesis differs from its reference, word by word. */
export interface WordErrors {
  /** Words in the reference: the denominator of WER. */
  referenceWords: number
  substitutions: number
  deletions: number
  insertions: number
}

interface Cell {
  cost: number
  substitutions: number
  deletions: number
  insertions: number
}

/**
 * Aligns the two word sequences with the fewest edits (Levenshtein distance over words)
 * and counts each kind of edit. On ties, a substitution is preferred over a deletion, and
 * a deletion over an insertion, so the counts are deterministic.
 */
export function countWordErrors(reference: string[], hypothesis: string[]): WordErrors {
  // previous[j] / current[j]: the best alignment of reference[0, i) with hypothesis[0, j).
  let previous: Cell[] = Array.from({ length: hypothesis.length + 1 }, (_, j) => ({
    cost: j,
    substitutions: 0,
    deletions: 0,
    insertions: j
  }))
  for (let i = 1; i <= reference.length; i++) {
    const current: Cell[] = [{ cost: i, substitutions: 0, deletions: i, insertions: 0 }]
    for (let j = 1; j <= hypothesis.length; j++) {
      const diagonal = previous[j - 1]
      const same = reference[i - 1] === hypothesis[j - 1]
      const candidates: Cell[] = [
        {
          ...diagonal,
          cost: diagonal.cost + (same ? 0 : 1),
          substitutions: diagonal.substitutions + (same ? 0 : 1)
        },
        { ...previous[j], cost: previous[j].cost + 1, deletions: previous[j].deletions + 1 },
        {
          ...current[j - 1],
          cost: current[j - 1].cost + 1,
          insertions: current[j - 1].insertions + 1
        }
      ]
      current.push(candidates.reduce((best, cell) => (cell.cost < best.cost ? cell : best)))
    }
    previous = current
  }
  const { substitutions, deletions, insertions } = previous[hypothesis.length]
  return { referenceWords: reference.length, substitutions, deletions, insertions }
}

/** Word error rate: (substitutions + deletions + insertions) / reference words. Can exceed 1. */
export function wordErrorRate(errors: WordErrors): number {
  const edits = errors.substitutions + errors.deletions + errors.insertions
  if (errors.referenceWords === 0) {
    if (edits === 0) return 0
    throw new Error('WER is undefined for an empty reference with words in the hypothesis')
  }
  return edits / errors.referenceWords
}

/**
 * Adds up the errors of many clips, so the corpus WER weights each clip by its length
 * (the usual way to report WER over a dataset).
 */
export function sumWordErrors(all: WordErrors[]): WordErrors {
  return all.reduce(
    (total, e) => ({
      referenceWords: total.referenceWords + e.referenceWords,
      substitutions: total.substitutions + e.substitutions,
      deletions: total.deletions + e.deletions,
      insertions: total.insertions + e.insertions
    }),
    { referenceWords: 0, substitutions: 0, deletions: 0, insertions: 0 }
  )
}
