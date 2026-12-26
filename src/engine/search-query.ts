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

/**
 * Words of a Question that say nothing about what it is about: Portuguese and English articles,
 * prepositions, pronouns, question words and common verbs. Compared without accents.
 */
const QUESTION_STOPWORDS = new Set(
  (
    'a o as os um uma uns umas de do da dos das em no na nos nas num numa por pelo pela pelos ' +
    'pelas para pra pro com sem sobre ate apos entre e ou mas nem que se como quando onde quem ' +
    'qual quais quanto quanta quantos quantas porque ja nao sim so mais muito tambem ainda entao ' +
    'isso isto esse essa esses essas este esta estes estas aquele aquela ele ela eles elas eu nos ' +
    'voce voces lhe me meu minha seu sua nosso nossa foi foram era ser sera vai vao vamos ir fica ' +
    'ficou ficar tem ter teve tinha deve devem pode podem precisa disse falou falamos sabe saber ' +
    'reuniao reunioes the of to and or for in on at is are was were what who when where which ' +
    'how why did does do about from with by into over after before has have had be been will ' +
    'would can could should we us our you your they them their he she his her it its this that ' +
    'these those there any some all not no yes so than then also just get got say said ' +
    'meeting meetings'
  ).split(' ')
)

const fold = (word: string): string => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Turns a Question into an FTS5 query that finds Segments sharing any of its content words: a
 * Question's words are never all in one Segment, so they are joined with OR (bm25 ranks Segments
 * with more of them, and rarer ones, first). Stopwords and one-letter words are dropped; a
 * word of two or three letters ("CI", "RH", "API") must match whole, as a prefix it would match
 * half the language ("ent" → "entrega").
 * Null when no content word is left.
 */
export function questionMatchQuery(question: string): string | null {
  const words = (question.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).filter(
    (word) => word.length > 1 && !QUESTION_STOPWORDS.has(fold(word))
  )
  const unique = [...new Set(words.map((word) => word.toLowerCase()))]
  return unique.length > 0
    ? unique.map((word) => (word.length > 3 ? `"${word}"*` : `"${word}"`)).join(' OR ')
    : null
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
