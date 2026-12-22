// Pairs the items a model wrote in a Summary with the items the ground truth expects, without
// an LLM judge: a deterministic lexical rule, so a rerun scores the same Summary the same way
// and the rule can be read, tested and argued with. Documented in evals/README.md.
import { normalizeForWer } from './normalize'

/**
 * Words that carry no content in an item: articles, prepositions, pronouns, question words,
 * auxiliaries and the "feira" of weekday names ("quinta-feira" is said "quinta" too).
 * Compared after diacritics are folded.
 */
const STOPWORDS = new Set(
  (
    'a o as os um uns de do da dos das em no na nos nas num numa por pelo pela pelos pelas ' +
    'para pra pro com sem sob sobre ate apos entre e ou mas nem que se como quando onde quem ' +
    'ja nao sim so mais muito pouco tambem ainda entao isso isto esse essa esses essas este ' +
    'esta estes estas aquele aquela ele ela eles elas eu nos voce voces lhe seu sua seus suas ' +
    'meu minha nosso nossa ser sera serao foi vai vao ir fica ficar ter tem terao deve devem ' +
    'precisa precisam feira the of to and or for in on at'
  ).split(' ')
)

/**
 * Words are cut to this many letters, a crude Portuguese stemmer: "migração"/"migrar" → "migr",
 * "leva"/"levar" → "leva". Four letters beat five and six on the calibration set.
 */
const STEM_LENGTH = 4

/**
 * The content words of an item, normalized as for WER (case, punctuation, numbers spelled
 * out), with diacritics folded, stopwords dropped and each word cut to its first letters.
 */
export function itemTokens(text: string): Set<string> {
  return new Set(
    normalizeForWer(text, { removeDiacritics: true })
      .filter((word) => !STOPWORDS.has(word))
      .map((word) => word.slice(0, STEM_LENGTH))
  )
}

/** Dice coefficient of two word sets: 2 × shared ÷ (size A + size B); 0 when both are empty. */
export function dice(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size + right.size === 0) return 0
  let shared = 0
  for (const token of left) if (right.has(token)) shared++
  return (2 * shared) / (left.size + right.size)
}

/** Dice coefficient of the two items' content words: 1 when they share all, 0 when none. */
export function textSimilarity(a: string, b: string): number {
  return dice(itemTokens(a), itemTokens(b))
}

/**
 * The lowest similarity at which a generated item counts as the expected one. Chosen on the
 * calibration set in tests/evals/item-matching.test.ts (reworded items like a model writes
 * them must match; the other items of the same meeting must not).
 */
export const MATCH_THRESHOLD = 0.4

/** An expected item and the generated item that stands for it, by their positions. */
export interface ItemMatch {
  expected: number
  generated: number
  similarity: number
}

/**
 * One-to-one pairs of expected and generated items at or above `threshold`: the most similar
 * pair first, then the most similar among the rest, and so on (ties by position, so the
 * result is deterministic). An item is never matched twice, so writing the same Decision
 * three times counts once.
 */
export function matchItems(
  expected: readonly string[],
  generated: readonly string[],
  threshold = MATCH_THRESHOLD
): ItemMatch[] {
  const candidates: ItemMatch[] = []
  expected.forEach((e, i) =>
    generated.forEach((g, j) => {
      const similarity = textSimilarity(e, g)
      if (similarity >= threshold) candidates.push({ expected: i, generated: j, similarity })
    })
  )
  candidates.sort(
    (x, y) => y.similarity - x.similarity || x.expected - y.expected || x.generated - y.generated
  )
  const usedExpected = new Set<number>()
  const usedGenerated = new Set<number>()
  const matches: ItemMatch[] = []
  for (const candidate of candidates) {
    if (usedExpected.has(candidate.expected) || usedGenerated.has(candidate.generated)) continue
    usedExpected.add(candidate.expected)
    usedGenerated.add(candidate.generated)
    matches.push(candidate)
  }
  return matches.sort((x, y) => x.expected - y.expected)
}
