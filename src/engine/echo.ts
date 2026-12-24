import type { Channel } from './types'

/** Text said over a time range of the Meeting: a Segment, or a line of a script. */
export interface TimedText {
  startMs: number
  endMs: number
  text: string
}

/** A transcribed Segment of a live Meeting, with the Channel it came from. */
export interface ChannelSegment extends TimedText {
  channel: Channel | null
}

/** When a "Me" Segment counts as an echo of the system audio (see `dropEchoes`). */
export interface EchoRule {
  /** Share of the "Me" Segment's words that the system audio says in the same order. */
  minSimilarity: number
  /** Shorter "Me" Segments are always kept: "Sim." or "Claro." too often match by chance. */
  minWords: number
  /** How far apart in time the two Channels' Segments may be and still be compared. */
  toleranceMs: number
}

/**
 * Chosen on the echo eval (`npm run eval:echo`, evals/results/echo.md): the User repeating a few
 * of the others' words while they talk scored up to 0.80 there, nearly every clean echo 0.9 to
 * 1.0. Above 0.80 the rule dropped none of the User's Segments; 0.85 keeps a margin.
 */
export const ECHO_RULE: EchoRule = { minSimilarity: 0.85, minWords: 3, toleranceMs: 0 }

/** Lowercase words without accents or punctuation, so the two Channels' spellings compare. */
const wordsOf = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** Length of the longest common subsequence of two word lists (words in the same order). */
function commonWordsInOrder(a: string[], b: string[]): number {
  let previous = new Array<number>(b.length + 1).fill(0)
  for (const word of a) {
    const row = new Array<number>(b.length + 1).fill(0)
    for (let j = 0; j < b.length; j++) {
      row[j + 1] = word === b[j] ? previous[j] + 1 : Math.max(previous[j + 1], row[j])
    }
    previous = row
  }
  return previous[b.length]
}

/**
 * The most of `words` that some stretch of `around` twice as long says in the same order. An
 * echo repeats a stretch of what was said; a reply made of common words ("eu acho que não")
 * would otherwise find each of them, far apart, in a long Segment.
 */
function commonWordsInAStretch(words: string[], around: string[]): number {
  const stretch = Math.min(around.length, 2 * words.length)
  let best = 0
  for (let start = 0; start + stretch <= around.length && best < words.length; start++) {
    best = Math.max(best, commonWordsInOrder(words, around.slice(start, start + stretch)))
  }
  return best
}

/** How much a "Me" Segment repeats the system audio around it. */
export interface EchoSimilarity {
  /** Words of the "Me" Segment. */
  words: number
  /**
   * Share of them (0 to 1) that the system audio's Segments overlapping it in time (within
   * `toleranceMs`) say in the same order, within a stretch at most twice as long as the "Me"
   * Segment; 0 when it has no words.
   */
  similarity: number
}

export function echoSimilarity(
  segment: TimedText,
  systemSegments: TimedText[],
  toleranceMs: number
): EchoSimilarity {
  const words = wordsOf(segment.text)
  const around = systemSegments
    .filter(
      (s) => s.startMs < segment.endMs + toleranceMs && s.endMs > segment.startMs - toleranceMs
    )
    .flatMap((s) => wordsOf(s.text))
  const similarity = words.length === 0 ? 0 : commonWordsInAStretch(words, around) / words.length
  return { words: words.length, similarity }
}

/** Whether a "Me" Segment is an echo of `systemSegments` under `rule`. */
export function isEcho(
  segment: TimedText,
  systemSegments: TimedText[],
  rule: EchoRule = ECHO_RULE
): boolean {
  const { words, similarity } = echoSimilarity(segment, systemSegments, rule.toleranceMs)
  return words >= rule.minWords && similarity >= rule.minSimilarity
}

/**
 * Removes the "Me" (microphone) Segments that repeat what the system audio says at the same
 * time: the call played on speakers and picked up by the microphone. A "Me" Segment with no
 * "Others" Segment overlapping it is never dropped. Every other Segment is returned as it was,
 * in the same order.
 */
export function dropEchoes<S extends ChannelSegment>(
  segments: S[],
  rule: EchoRule = ECHO_RULE
): S[] {
  const system = segments.filter((s) => s.channel === 'system')
  return segments.filter((s) => s.channel !== 'microphone' || !isEcho(s, system, rule))
}
