import type { ExcerptPart } from './types'

// Markers FTS5's snippet()/highlight() put around matched words. Control characters
// never appear in transcribed or typed text, so splitting on them is safe.
export const MATCH_START = '\u0002'
export const MATCH_END = '\u0003'

/**
 * Turns what the User typed into an FTS5 query that can never be a syntax error: every
 * word becomes a quoted prefix term ("orça"*), so FTS5 operators (AND, OR, NOT, NEAR),
 * column filters, quotes and parentheses are searched as plain words or dropped. All
 * words must match. Returns null when nothing searchable is left.
 */
export function toMatchQuery(input: string): string | null {
  // Letters, digits and combining marks: the characters unicode61 keeps inside a token.
  const words = input.match(/[\p{L}\p{N}\p{M}]+/gu)
  return words ? words.map((word) => `"${word}"*`).join(' ') : null
}

/** Splits a marked-up snippet into plain and matched parts. */
export function toExcerpt(marked: string): ExcerptPart[] {
  const parts: ExcerptPart[] = []
  for (const piece of marked.split(MATCH_START)) {
    const [matched, rest] = piece.includes(MATCH_END) ? piece.split(MATCH_END) : [null, piece]
    if (matched) parts.push({ text: matched, matched: true })
    if (rest) parts.push({ text: rest, matched: false })
  }
  return parts
}
