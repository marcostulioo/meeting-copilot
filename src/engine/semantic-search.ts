// Search by meaning: what is embedded for each Segment, how vectors are stored and compared, and
// how hits found by meaning are combined with word search. Pure functions, no I/O.
import type { SearchHit } from './types'

/**
 * The text embedded for each Segment: the Segment with up to `contextSegments` Segments before and
 * after it, so a short reply ("Consigo, sim.") carries what it answers. One text per Segment, in
 * order, so a hit always points at one Segment.
 */
export function segmentTexts(segments: { text: string }[], contextSegments: number): string[] {
  return segments.map((_, index) =>
    segments
      .slice(Math.max(0, index - contextSegments), index + contextSegments + 1)
      .map((segment) => segment.text.trim())
      .join(' ')
  )
}

/**
 * A unit-length vector as stored: one signed byte per dimension (×127), a quarter of the space of
 * 32-bit floats, for a loss in similarity far below what tells Segments apart.
 */
export function toVectorBlob(vector: Float32Array): Uint8Array {
  const bytes = new Int8Array(vector.length)
  for (let i = 0; i < vector.length; i++) {
    bytes[i] = Math.max(-127, Math.min(127, Math.round(vector[i] * 127)))
  }
  return new Uint8Array(bytes.buffer)
}

/** The cosine similarity of a unit-length query vector and a stored vector (see `toVectorBlob`). */
export function similarity(query: Float32Array, blob: Uint8Array): number {
  const stored = new Int8Array(blob.buffer, blob.byteOffset, blob.byteLength)
  if (stored.length !== query.length) return -1
  let dot = 0
  let norm = 0
  for (let i = 0; i < stored.length; i++) {
    dot += query[i] * stored[i]
    norm += stored[i] * stored[i]
  }
  return norm === 0 ? 0 : dot / Math.sqrt(norm)
}

/** A stored vector, with what a hit needs to show. */
export interface StoredVector<T> {
  vector: Uint8Array
  item: T
}

/**
 * The `k` items whose vectors are closest to the query, closest first, leaving out those under
 * `minSimilarity` (with a model, every text has nearest neighbors, related or not).
 */
export function nearest<T>(
  query: Float32Array,
  stored: Iterable<StoredVector<T>>,
  k: number,
  minSimilarity: number
): { item: T; similarity: number }[] {
  const best: { item: T; similarity: number }[] = []
  for (const { vector, item } of stored) {
    const score = similarity(query, vector)
    if (score < minSimilarity) continue
    if (best.length === k && score <= best[k - 1].similarity) continue
    const at = best.findIndex((b) => score > b.similarity)
    best.splice(at < 0 ? best.length : at, 0, { item, similarity: score })
    if (best.length > k) best.pop()
  }
  return best
}

/** The Segment a hit points at; undefined for a hit on a Meeting's title or User Notes. */
const segmentIdOf = (hit: SearchHit): number | undefined =>
  hit.match.source === 'segment' ? hit.match.segmentId : undefined

/** How close a Segment must be to a Question to be sent with it (see `questionHits`). */
export interface QuestionFloors {
  /** For a Segment that also shares a word with the Question: search by meaning's own floor. */
  withWords: number
  /** For a Segment found by meaning alone: higher, since nothing else says it is relevant. */
  meaningOnly: number
}

/**
 * The relevance gate of a Question (ticket 33): which word hits and which Segments close in
 * meaning may be sent to the provider. Sharing a word is not enough (a Question about a football
 * match shares "ano" with half the Meetings), so a word hit goes only when its Segment is also as
 * close in meaning as search asks; a Segment that shares no word must be closer still. `scored` is
 * every Segment in reach with its similarity to the Question; a word hit with no similarity
 * (search by meaning off or paused, or its Meeting not indexed yet) cannot be judged and goes as
 * before. At most `meaningCandidates` meaning hits, closest first.
 */
export function questionHits(
  words: SearchHit[],
  scored: { item: SearchHit; similarity: number }[],
  floors: QuestionFloors,
  meaningCandidates: number
): { words: SearchHit[]; meaning: SearchHit[] } {
  const closeness = new Map(scored.map(({ item, similarity }) => [segmentIdOf(item), similarity]))
  return {
    words: words.filter((hit) => {
      const close = closeness.get(segmentIdOf(hit))
      return close === undefined || close >= floors.withWords
    }),
    meaning: scored
      .filter(({ similarity }) => similarity >= floors.meaningOnly)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, meaningCandidates)
      .map(({ item }) => item)
  }
}

/** Every stored item with its similarity to a unit-length query vector, in the stored order. */
export function scoreAll<T>(
  query: Float32Array,
  stored: Iterable<StoredVector<T>>
): { item: T; similarity: number }[] {
  return Array.from(stored, ({ vector, item }) => ({ item, similarity: similarity(query, vector) }))
}

/** Reciprocal rank fusion's constant: how much the first ranks weigh over the next ones. */
export const RRF_K = 60

/**
 * Word search and search by meaning as one list, best first. Hits on a Meeting's title or User
 * Notes (word search only) come first, as they do in word search. Segments follow, ranked by
 * reciprocal rank fusion: each list a Segment appears in adds 1 / (60 + its rank there), so a
 * Segment both searches found ranks above one only one of them found, and neither search's scores
 * (bm25, cosine) need to be on a common scale. A Segment found only by meaning is marked
 * `byMeaning`. At most `limit` hits.
 */
export function fuseHits(words: SearchHit[], meaning: SearchHit[], limit: number): SearchHit[] {
  const meetingWide = words.filter((hit) => hit.match.source !== 'segment')
  const scores = new Map<number, { hit: SearchHit; score: number }>()
  const add = (hits: SearchHit[], byMeaning: boolean): void => {
    hits
      .filter((hit) => hit.match.source === 'segment')
      .forEach((hit, rank) => {
        const id = (hit.match as { segmentId: number }).segmentId
        const score = 1 / (RRF_K + rank + 1)
        const seen = scores.get(id)
        if (seen) seen.score += score
        else scores.set(id, { hit: byMeaning ? { ...hit, byMeaning: true } : hit, score })
      })
  }
  add(words, false)
  add(meaning, true)
  const segments = [...scores.values()].sort((a, b) => b.score - a.score).map((s) => s.hit)
  return [...meetingWide, ...segments].slice(0, limit)
}
