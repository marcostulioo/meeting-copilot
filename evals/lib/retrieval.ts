// The retrieval eval's dataset, scoring and report (ticket 26): which embedding model, how much
// context and which similarity floor make search by meaning find the moments the User asks for
// in other words. Pure functions; evals/commands/retrieval.eval.ts runs the searches.

/** A question about one synthetic meeting, with the turns that answer it. */
export interface RetrievalQuery {
  id: string
  /** A synthetic meeting's id, e.g. "01-sprint-planning". */
  meeting: string
  query: string
  /** 0-based indexes into that meeting's turns. */
  turns: number[]
}

export interface RetrievalDataset {
  queries: RetrievalQuery[]
  /** Queries about nothing any meeting said: what search by meaning offers for them is noise. */
  offTopic: string[]
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Reads evals/datasets/retrieval/queries.json, checked against the meetings it refers to
 * (`turnsPerMeeting`: each meeting's id and how many turns it has). Throws on any mistake.
 */
export function parseRetrievalDataset(
  json: unknown,
  turnsPerMeeting: Map<string, number>
): RetrievalDataset {
  if (!isObject(json)) throw new Error('The retrieval dataset is not an object')
  if (json.schemaVersion !== 1) throw new Error('The retrieval dataset needs schemaVersion 1')
  if (!Array.isArray(json.queries)) throw new Error('The retrieval dataset needs queries')
  const seen = new Set<string>()
  const queries = json.queries.map((entry: unknown): RetrievalQuery => {
    if (!isObject(entry) || typeof entry.id !== 'string') throw new Error('A query has no id')
    const { id, meeting, query, turns } = entry
    if (seen.has(id)) throw new Error(`${id} twice`)
    seen.add(id)
    const turnCount = typeof meeting === 'string' ? turnsPerMeeting.get(meeting) : undefined
    if (turnCount === undefined) throw new Error(`${id}: unknown meeting ${String(meeting)}`)
    if (typeof query !== 'string' || query.trim() === '') throw new Error(`${id}: blank query`)
    if (!Array.isArray(turns) || turns.length === 0) throw new Error(`${id}: no turns`)
    for (const turn of turns) {
      if (!Number.isInteger(turn) || turn < 0 || turn >= turnCount) {
        throw new Error(`${id}: turn ${String(turn)} is not one of ${meeting}'s ${turnCount}`)
      }
    }
    return { id, meeting: meeting as string, query, turns: turns as number[] }
  })
  const { offTopic } = json
  if (!Array.isArray(offTopic) || offTopic.some((q) => typeof q !== 'string' || !q.trim())) {
    throw new Error('offTopic must list queries')
  }
  return { queries, offTopic: offTopic as string[] }
}

export interface TimeSpan {
  startMs: number
  endMs: number
}

/** A Segment in a ranked list of hits. */
export interface RankedSegment extends TimeSpan {
  meetingId: string
}

/**
 * The 1-based rank of the first hit that answers the query: a Segment of the target meeting that
 * overlaps one of its answering turns. `null` entries are hits on a title or User Notes, which
 * take a place in the list but answer nothing here. Null when no hit answers.
 */
export function firstRelevantRank(
  ranked: (RankedSegment | null)[],
  target: { meetingId: string; spans: TimeSpan[] }
): number | null {
  const index = ranked.findIndex(
    (hit) =>
      hit !== null &&
      hit.meetingId === target.meetingId &&
      target.spans.some((span) => hit.startMs < span.endMs && span.startMs < hit.endMs)
  )
  return index < 0 ? null : index + 1
}

/** The share of queries answered within the first `k` hits (`ranks` from `firstRelevantRank`). */
export function recallAt(ranks: (number | null)[], k: number): number {
  if (ranks.length === 0) return 0
  return ranks.filter((rank) => rank !== null && rank <= k).length / ranks.length
}

/**
 * The similarity floor: raising it from the lowest tried, the last one before a floor loses more
 * than one answered query in the first 10 hybrid hits (compared with the best floor tried). A
 * higher floor offers fewer unrelated Segments (see the off-topic queries) for a query nothing
 * answers.
 */
export function chooseMinSimilarity(
  points: { minSimilarity: number; answeredAt10: number }[]
): number {
  const best = Math.max(...points.map((p) => p.answeredAt10))
  const rising = [...points].sort((a, b) => a.minSimilarity - b.minSimilarity)
  const firstTooHigh = rising.findIndex((p) => p.answeredAt10 < best - 1)
  return rising[Math.max(1, firstTooHigh < 0 ? rising.length : firstTooHigh) - 1].minSimilarity
}

export type RetrievalMethod = 'words' | 'meaning' | 'hybrid'

export interface Recall {
  at5: number
  at10: number
}

/** One model with one context size, at the similarity floor chosen for it. */
export interface RetrievalResult {
  model: string
  /** Segments embedded before and after each one. */
  contextSegments: number
  minSimilarity: number
  recall: Record<RetrievalMethod, Recall>
  /** Meaning-only hits offered per off-topic query, on average. */
  offTopicHits: number
  modelBytes: number
  /** Embedding one meeting's Segments, on average. */
  indexMsPerMeeting: number
  /** Embedding a query and ranking every stored vector, median. */
  queryMs: number
  /** The embedding process's phys_footprint after indexing every meeting. */
  footprintBytes: number
}

/** A model must beat one this much smaller ... */
const SIZE_RATIO = 1.5
/** ... by more than this much hybrid recall at 10 to be picked over it. */
const RECALL_MARGIN = 0.05

export const WINNER_RULE_TEXT =
  'The winner has the best hybrid recall@10, then recall@5, then the least context. A model ' +
  'stays the pick over one under two thirds its size only if it finds more than 5 points more ' +
  '(hybrid recall@10): the embedding process holds the model in memory while it runs.'

function best(results: RetrievalResult[]): RetrievalResult {
  return [...results].sort(
    (a, b) =>
      b.recall.hybrid.at10 - a.recall.hybrid.at10 ||
      b.recall.hybrid.at5 - a.recall.hybrid.at5 ||
      a.contextSegments - b.contextSegments
  )[0]
}

/** Picks the model and context to ship, by `WINNER_RULE_TEXT`. */
export function pickRetrievalWinner(results: RetrievalResult[]): RetrievalResult {
  if (results.length === 0) throw new Error('No results to pick from')
  let winner = best(results)
  for (;;) {
    const smaller = results.filter(
      (r) =>
        r.modelBytes * SIZE_RATIO < winner.modelBytes &&
        winner.recall.hybrid.at10 - r.recall.hybrid.at10 <= RECALL_MARGIN + 1e-9
    )
    if (smaller.length === 0) return winner
    winner = best(smaller)
  }
}

export interface RetrievalReport {
  generatedAt: string
  machine: string
  os: string
  whisperModel: string
  meetings: number
  segments: number
  queries: number
  offTopicQueries: number
  results: RetrievalResult[]
  winner: RetrievalResult
}

const percent = (share: number): string => `${Math.round(share * 100)}%`
const megabytes = (bytes: number): string => `${Math.round(bytes / 1e6)} MB`
const pair = ({ at5, at10 }: Recall): string => `${percent(at5)} / ${percent(at10)}`
const context = (segments: number): string =>
  segments === 0
    ? 'each Segment alone'
    : `${segments} Segment${segments === 1 ? '' : 's'} of context on each side`

export function renderRetrievalMarkdown(report: RetrievalReport): string {
  const { winner } = report
  return [
    '# Retrieval eval',
    '',
    `Generated ${report.generatedAt} on ${report.machine}, ${report.os}, by \`npm run eval:retrieval\`.`,
    '',
    `${report.queries} queries written by hand in other words than the ${report.meetings} synthetic ` +
      `meetings used (${report.segments} Segments, transcribed with ${report.whisperModel}), plus ` +
      `${report.offTopicQueries} off-topic queries. Every query searches all meetings at once, as ` +
      'the History window does. A query counts as found at k when one of the first k hits is a ' +
      'Segment of its meeting that overlaps a turn that answers it.',
    '',
    '| Model | Context | Floor | Words @5 / @10 | Meaning @5 / @10 | Hybrid @5 / @10 | Off-topic hits | Model size | Index / meeting | Query | Process footprint |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...report.results.map(
      (r) =>
        `| ${r.model} | ${r.contextSegments} | ${r.minSimilarity.toFixed(2)} | ${pair(r.recall.words)} | ` +
        `${pair(r.recall.meaning)} | ${pair(r.recall.hybrid)} | ${r.offTopicHits.toFixed(1)} | ` +
        `${megabytes(r.modelBytes)} | ${Math.round(r.indexMsPerMeeting)} ms | ` +
        `${Math.round(r.queryMs)} ms | ${megabytes(r.footprintBytes)} |`
    ),
    '',
    '- **Context**: Segments embedded before and after each one, with it.',
    '- **Floor**: the similarity under which search by meaning offers nothing; raised from 0 ' +
      'until one more step would lose more than one query found in the first 10 hybrid hits.',
    '- **Hybrid**: word hits and meaning hits fused by reciprocal rank fusion (k = 60), as the app ' +
      'ranks them.',
    '- **Off-topic hits**: Segments search by meaning still offers, on average, for a query no ' +
      'meeting answers.',
    '',
    `**Winner: ${winner.model}, ${context(winner.contextSegments)}, similarity floor ${winner.minSimilarity.toFixed(2)}.**`,
    '',
    WINNER_RULE_TEXT,
    ''
  ].join('\n')
}
