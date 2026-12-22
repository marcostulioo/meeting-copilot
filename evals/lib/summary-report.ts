// The summary eval's results: per-model metrics pooled over every meeting and run, the rule that
// picks the default summary model (written down before the first real run), and the Markdown
// committed next to the JSON in evals/results/.
import type { CostEstimate, SummaryCost, Usage } from './summary-cost'
import type { RelayedCall } from './summary-relay'
import type { CategoryCounts, MeetingScore, Tally } from './summary-scoring'

/** One Summary of one meeting by one model, scored. */
export interface SummaryAttempt {
  model: string
  /** 1-based: each meeting is summarized `runs` times by each model. */
  run: number
  meetingId: string
  score: MeetingScore
  /** The request the relay passed on; null when the engine failed before sending one. */
  call: RelayedCall | null
  usage?: Usage
  cost: SummaryCost | null
}

export interface CategoryResult extends CategoryCounts {
  /** Matched ÷ generated: how much of what the model wrote was expected. */
  precision: number
  /** Matched ÷ expected: how much of what was expected the model found. */
  recall: number
  /** Harmonic mean of precision and recall. */
  f1: number
}

export interface ModelResult {
  model: string
  summaries: number
  failures: { schema: number; provider: number }
  /** Failed Summaries of either kind ÷ Summaries. */
  failureRate: number
  schemaFailureRate: number
  decisions: CategoryResult
  actionItems: CategoryResult
  openQuestions: CategoryResult
  /** Over matched Action Items; null when none matched. */
  ownerAccuracy: number | null
  dueDateAccuracy: number | null
  /** Matched items whose evidence overlaps the expected turns ÷ matched items. */
  evidenceValidity: number | null
  /** Mean of the Decision F1 and the Action Item F1: what the winner is picked by. */
  score: number
  /** The score of each run alone, to show the spread between runs of the same model. */
  scoreByRun: number[]
  /** Of the requests the upstream answered (any HTTP status). */
  latencyMs: { median: number; max: number } | null
  /** Mean per Summary that reported usage. */
  tokens: { prompt: number; completion: number; reasoning: number } | null
  /** `allCharged`: no cost was priced from tokens; every known one is what OpenRouter charged. */
  costUsd: { total: number; perSummary: number; allCharged: boolean }
  /** How many requests each provider served. */
  providers: Record<string, number>
}

const ratio = (numerator: number, denominator: number): number =>
  denominator === 0 ? 0 : numerator / denominator

function categoryResult(counts: CategoryCounts[]): CategoryResult {
  const expected = counts.reduce((sum, c) => sum + c.expected, 0)
  const generated = counts.reduce((sum, c) => sum + c.generated, 0)
  const matched = counts.reduce((sum, c) => sum + c.matched, 0)
  const precision = ratio(matched, generated)
  const recall = ratio(matched, expected)
  return {
    expected,
    generated,
    matched,
    precision,
    recall,
    f1: ratio(2 * precision * recall, precision + recall)
  }
}

function accuracy(tallies: Tally[]): number | null {
  const total = tallies.reduce((sum, t) => sum + t.total, 0)
  return total === 0 ? null : tallies.reduce((sum, t) => sum + t.correct, 0) / total
}

const qualityScore = (scores: MeetingScore[]): number =>
  (categoryResult(scores.map((s) => s.decisions)).f1 +
    categoryResult(scores.map((s) => s.actionItems)).f1) /
  2

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const mean = (values: number[]): number => values.reduce((sum, v) => sum + v, 0) / values.length

/**
 * Pools every attempt of a model (micro-average): precision, recall and F1 come from the summed
 * counts, so a meeting with more items weighs more and one empty meeting cannot swing the result.
 */
export function summarizeModel(model: string, attempts: SummaryAttempt[]): ModelResult {
  const scores = attempts.map((a) => a.score)
  const failures = {
    schema: scores.filter((s) => s.failure?.kind === 'schema').length,
    provider: scores.filter((s) => s.failure?.kind === 'provider').length
  }
  const runs = [...new Set(attempts.map((a) => a.run))].sort((a, b) => a - b)
  // Only requests the upstream answered: a relay that could not reach it measured no model.
  const latencies = attempts.flatMap((a) => (a.call && !a.call.error ? [a.call.latencyMs] : []))
  const usages = attempts.flatMap((a) => (a.usage ? [a.usage] : []))
  const costs = attempts.flatMap((a) => (a.cost ? [a.cost] : []))
  const totalCost = costs.reduce((sum, c) => sum + c.usd, 0)
  const providers: Record<string, number> = {}
  for (const attempt of attempts) {
    const provider = attempt.call?.provider
    if (provider) providers[provider] = (providers[provider] ?? 0) + 1
  }
  return {
    model,
    summaries: attempts.length,
    failures,
    failureRate: ratio(failures.schema + failures.provider, attempts.length),
    schemaFailureRate: ratio(failures.schema, attempts.length),
    decisions: categoryResult(scores.map((s) => s.decisions)),
    actionItems: categoryResult(scores.map((s) => s.actionItems)),
    openQuestions: categoryResult(scores.map((s) => s.openQuestions)),
    ownerAccuracy: accuracy(scores.map((s) => s.owner)),
    dueDateAccuracy: accuracy(scores.map((s) => s.dueDate)),
    evidenceValidity: accuracy(scores.map((s) => s.evidence)),
    score: qualityScore(scores),
    scoreByRun: runs.map((run) =>
      qualityScore(attempts.filter((a) => a.run === run).map((a) => a.score))
    ),
    latencyMs: latencies.length ? { median: median(latencies), max: Math.max(...latencies) } : null,
    tokens: usages.length
      ? {
          prompt: mean(usages.map((u) => u.prompt_tokens ?? 0)),
          completion: mean(usages.map((u) => u.completion_tokens ?? 0)),
          reasoning: mean(usages.map((u) => u.completion_tokens_details?.reasoning_tokens ?? 0))
        }
      : null,
    costUsd: {
      total: totalCost,
      perSummary: ratio(totalCost, attempts.length),
      allCharged: costs.every((c) => c.charged)
    },
    providers
  }
}

/** The rule that picks the default summary model, fixed before the first real run. */
export const WINNER_RULE = {
  maxFailureRate: 0.1,
  minEvidenceValidity: 0.8,
  maxMedianLatencyMs: 30_000,
  maxCostPerSummaryUsd: 0.01,
  nearTie: 0.05
}

export const WINNER_RULE_TEXT =
  `Eligible: at most ${WINNER_RULE.maxFailureRate * 100}% of Summaries failed (schema or provider), ` +
  `at least ${WINNER_RULE.minEvidenceValidity * 100}% of the found items' evidence links valid, ` +
  `median latency at most ${WINNER_RULE.maxMedianLatencyMs / 1000} s and at most ` +
  `$${WINNER_RULE.maxCostPerSummaryUsd} per Summary. Among eligible models, the best score ` +
  `(mean of the Decision F1 and the Action Item F1) wins; when others score within ` +
  `${WINNER_RULE.nearTie} of it (within the noise of a dataset this small), the fastest of ` +
  `them (median latency) wins instead. No eligible model: the provisional default stays.`

const percent = (value: number | null): string =>
  value === null ? '–' : `${Math.round(value * 100)}%`

/** Why a model cannot be the default, or null when it can. */
function ineligibility(result: ModelResult): string | null {
  const rule = WINNER_RULE
  if (result.failureRate > rule.maxFailureRate) {
    return `${percent(result.failureRate)} of Summaries failed`
  }
  if ((result.evidenceValidity ?? 0) < rule.minEvidenceValidity) {
    return `${percent(result.evidenceValidity)} of evidence links valid`
  }
  if (!result.latencyMs) return 'no answered request'
  if (result.latencyMs.median > rule.maxMedianLatencyMs) {
    return `median latency ${(result.latencyMs.median / 1000).toFixed(1)} s`
  }
  if (result.costUsd.perSummary > rule.maxCostPerSummaryUsd) {
    return `$${result.costUsd.perSummary.toFixed(4)} per Summary`
  }
  return null
}

export interface Winner {
  model: string | null
  reason: string
}

/** Applies WINNER_RULE. */
export function pickWinner(results: ModelResult[]): Winner {
  const eligible = results.filter((r) => ineligibility(r) === null)
  if (eligible.length === 0) {
    const why = results.map((r) => `${r.model}: ${ineligibility(r)}`).join('; ')
    return { model: null, reason: `No model is eligible (${why}).` }
  }
  const best = eligible.reduce((a, b) => (b.score > a.score ? b : a))
  const contenders = eligible.filter((r) => best.score - r.score <= WINNER_RULE.nearTie)
  const fastest = contenders.reduce((a, b) => (b.latencyMs!.median < a.latencyMs!.median ? b : a))
  if (fastest === best) {
    return {
      model: best.model,
      reason: `Eligible, with the best score (${best.score.toFixed(2)}).`
    }
  }
  return {
    model: fastest.model,
    reason:
      `Scores ${fastest.score.toFixed(2)}, within ${WINNER_RULE.nearTie} of the best ` +
      `(${best.model}, ${best.score.toFixed(2)}), and is faster ` +
      `(median ${(fastest.latencyMs!.median / 1000).toFixed(1)} s against ` +
      `${(best.latencyMs!.median / 1000).toFixed(1)} s).`
  }
}

export interface SummaryReport {
  generatedAt: string
  commit: string
  machine: string
  os: string
  /** The Whisper model that made the Final Transcripts every model summarized. */
  whisperModel: string
  speakerSeparation: boolean
  /** Summaries of each meeting per model. */
  runs: number
  matchThreshold: number
  /** The cost estimated before calling. */
  estimate: CostEstimate[]
  models: ModelResult[]
  winner: Winner
  attempts: SummaryAttempt[]
}

const prf = (c: CategoryResult): string =>
  `${percent(c.precision)} / ${percent(c.recall)} / ${c.f1.toFixed(2)}`

export function renderSummaryMarkdown(report: SummaryReport): string {
  const rows = report.models.map((m) =>
    [
      m.model,
      prf(m.decisions),
      prf(m.actionItems),
      percent(m.openQuestions.recall),
      percent(m.ownerAccuracy),
      percent(m.dueDateAccuracy),
      percent(m.evidenceValidity),
      `${percent(m.failureRate)} (${percent(m.schemaFailureRate)})`,
      m.latencyMs ? `${(m.latencyMs.median / 1000).toFixed(1)} s` : '–',
      `$${m.costUsd.perSummary.toFixed(5)}${m.costUsd.allCharged ? '' : '*'}`,
      `${m.score.toFixed(2)} (${m.scoreByRun.map((s) => s.toFixed(2)).join(', ')})`
    ].join(' | ')
  )
  const meetings = [...new Set(report.attempts.map((a) => a.meetingId))]
  const perMeeting = meetings.map((meetingId) =>
    [
      meetingId,
      ...report.models.map((m) =>
        summarizeModel(
          m.model,
          report.attempts.filter((a) => a.model === m.model && a.meetingId === meetingId)
        ).score.toFixed(2)
      )
    ].join(' | ')
  )
  return [
    '# Summary eval',
    '',
    `Generated ${report.generatedAt} at commit \`${report.commit}\` on ${report.machine}, ${report.os}. ` +
      `Final Transcripts by Whisper ${report.whisperModel}` +
      `${report.speakerSeparation ? ' with Speaker separation' : ''}; ` +
      `each meeting summarized ${report.runs} time(s) per model through the engine, with its ` +
      `privacy routing. Items match at a similarity of ${report.matchThreshold} or more.`,
    '',
    '| Model | Decisions P / R / F1 | Action Items P / R / F1 | Open Questions recall | Owner | Due date | Evidence valid | Failed (schema) | Median latency | Cost per Summary | Score (per run) |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row} |`),
    '',
    '\\* priced from tokens at the dearest endpoint: OpenRouter reported no cost.',
    '',
    `**Winner: ${report.winner.model ?? 'none, the provisional default stays'}**. ${report.winner.reason}`,
    '',
    `Rule (fixed before the first run): ${WINNER_RULE_TEXT}`,
    '',
    '## Score per meeting',
    '',
    `| Meeting | ${report.models.map((m) => m.model).join(' | ')} |`,
    `| --- | ${report.models.map(() => '---').join(' | ')} |`,
    ...perMeeting.map((row) => `| ${row} |`),
    ''
  ].join('\n')
}
