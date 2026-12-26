// The ask eval's dataset, scoring and report (ticket 28): whether a Question's retrieval sends the
// Segments that answer it (free: measured on the request the engine builds, without calling a
// model), and, with --yes, whether the Answer is right, cites the right Segments and says "not
// found" when no meeting answers. Pure functions; evals/commands/ask.eval.ts drives the engine.
import type { Answer } from '../../src/engine/types'
import { itemTokens } from './item-matching'
import { firstRelevantRank, parseRetrievalDataset, type TimeSpan } from './retrieval'

/** A Question about one synthetic meeting, with the turns that answer it and a short answer. */
export interface AskQuestion {
  id: string
  /** A synthetic meeting's id, e.g. "01-sprint-planning". */
  meeting: string
  question: string
  /** 0-based indexes into that meeting's turns. */
  turns: number[]
  /** Every content word of it must be in a correct Answer, e.g. "Bruno" or "50 minutos". */
  expected: string
}

export interface AskDataset {
  questions: AskQuestion[]
  /** Questions about nothing any meeting said: the right Answer is "not found". */
  offTopic: string[]
}

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Reads evals/datasets/ask/questions.json, checked against the meetings it refers to
 * (`turnsPerMeeting`: each meeting's id and how many turns it has). Throws on any mistake.
 */
export function parseAskDataset(json: unknown, turnsPerMeeting: Map<string, number>): AskDataset {
  const entries =
    isObject(json) && Array.isArray(json.questions) ? (json.questions as unknown[]) : null
  // The retrieval eval's checks, with each Question as its query.
  const { queries, offTopic } = parseRetrievalDataset(
    isObject(json)
      ? {
          ...json,
          queries: entries?.map((entry) =>
            isObject(entry) ? { ...entry, query: entry.question } : entry
          )
        }
      : json,
    turnsPerMeeting
  )
  return {
    questions: queries.map(({ id, meeting, query, turns }, index) => {
      const { expected } = entries![index] as Json
      if (typeof expected !== 'string' || itemTokens(expected).size === 0) {
        throw new Error(`${id}: blank expected answer`)
      }
      return { id, meeting, question: query, turns, expected }
    }),
    offTopic
  }
}

/**
 * The IDs of the Segments a Question's request sent, in order: the "#<id> [" lines of its excerpts
 * message (see `answerRequestBody`). The Question's own message is not read, so a "#12" typed in
 * it never counts.
 */
export function sentSegmentIds(body: Record<string, unknown>): number[] {
  const messages = Array.isArray(body.messages) ? (body.messages as { content?: unknown }[]) : []
  const excerpts = messages.find(
    (m) => typeof m.content === 'string' && m.content.startsWith('Excerpts:\n')
  )
  if (!excerpts) return []
  return [...(excerpts.content as string).matchAll(/^#(\d+) \[/gm)].map((m) => Number(m[1]))
}

/** Whether every content word of `expected` (as `itemTokens` reads it) is in `answer`. */
export function answerIsCorrect(answer: string, expected: string): boolean {
  const said = itemTokens(answer)
  return [...itemTokens(expected)].every((token) => said.has(token))
}

/** Where a Segment of the eval's meetings is. */
export interface SegmentPlace extends TimeSpan {
  meetingId: string
}

/** The meeting (engine id) and the time spans of the turns that answer a Question. */
export interface AnswerTarget {
  meetingId: string
  spans: TimeSpan[]
}

/** What one Question's retrieval sent. */
export interface RetrievalOutcome {
  id: string
  /** About nothing any meeting said (no answering turns). */
  offTopic: boolean
  /** One of the Segments sent overlaps a turn that answers it. */
  found: boolean
  segmentsSent: number
  /** The request's size, estimated (see `estimateTokens`); 0 when nothing was sent. */
  promptTokens: number
}

export function scoreRetrieval(
  id: string,
  sent: number[],
  target: AnswerTarget | null,
  segments: ReadonlyMap<number, SegmentPlace>,
  promptTokens: number
): RetrievalOutcome {
  const found =
    target !== null &&
    firstRelevantRank(
      sent.map((segmentId) => segments.get(segmentId) ?? null),
      target
    ) !== null
  return { id, offTopic: target === null, found, segmentsSent: sent.length, promptTokens }
}

export interface RetrievalSummary {
  /** Share of on-topic Questions whose request held a Segment that answers them. */
  recall: number
  meanSegmentsSent: number
  meanPromptTokens: number
  /** Off-topic Questions for which nothing was close enough to send: answered on the Mac. */
  offTopicSentNothing: number
  offTopicQuestions: number
}

const mean = (values: number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length

export function summarizeRetrieval(outcomes: RetrievalOutcome[]): RetrievalSummary {
  const onTopic = outcomes.filter((o) => !o.offTopic)
  const offTopic = outcomes.filter((o) => o.offTopic)
  return {
    recall: mean(onTopic.map((o) => (o.found ? 1 : 0))),
    meanSegmentsSent: mean(onTopic.map((o) => o.segmentsSent)),
    meanPromptTokens: mean(onTopic.map((o) => o.promptTokens)),
    offTopicSentNothing: offTopic.filter((o) => o.segmentsSent === 0).length,
    offTopicQuestions: offTopic.length
  }
}

/** One Answer the paid part got, scored. */
export interface AnswerAttempt {
  id: string
  offTopic: boolean
  outcome: 'answered' | 'not-found' | 'failed'
  /** On topic: answered with every expected word. Off topic: said it was not found. */
  correct: boolean
  citations: number
  /** Citations of a Segment that overlaps a turn answering the Question (none off topic). */
  validCitations: number
  latencyMs: number
  /** What OpenRouter charged for it; null when no usage came back. */
  costUsd: number | null
  failure?: string
}

/** Scores one Answer (or the error the engine rejected with) against the Question. */
export function scoreAnswer(
  question: { id: string; expected: string | null; target: AnswerTarget | null },
  answer: Answer | Error,
  segments: ReadonlyMap<number, SegmentPlace>,
  call: { latencyMs: number; costUsd: number | null }
): AnswerAttempt {
  const offTopic = question.target === null
  const base = { id: question.id, offTopic, ...call }
  const failed = (failure: string): AnswerAttempt => ({
    ...base,
    outcome: 'failed',
    correct: false,
    citations: 0,
    validCitations: 0,
    failure
  })
  if (answer instanceof Error) return failed(answer.message)
  if (answer.kind === 'unavailable') {
    return failed(`search by meaning could not run (${answer.reason})`)
  }
  if (answer.kind === 'not-found') {
    return { ...base, outcome: 'not-found', correct: offTopic, citations: 0, validCitations: 0 }
  }
  const citations = answer.claims.flatMap((claim) => claim.citations)
  const valid = citations.filter((c) => {
    const place = segments.get(c.segmentId)
    return !!place && !!question.target && firstRelevantRank([place], question.target) !== null
  })
  const text = answer.claims.map((claim) => claim.text).join(' ')
  return {
    ...base,
    outcome: 'answered',
    correct: !offTopic && answerIsCorrect(text, question.expected!),
    citations: citations.length,
    validCitations: valid.length
  }
}

export interface AnswerSummary {
  onTopicAnswers: number
  /** Share of on-topic Answers with every expected word. */
  correct: number
  /** Share of on-topic Answers that said "not found". */
  notFoundOnTopic: number
  /** Share of all Citations (on and off topic) that point at an answering turn. */
  citationValidity: number
  offTopicAnswers: number
  /** Share of off-topic Answers that said "not found" (the right Answer). */
  notFoundOffTopic: number
  failures: number
  medianLatencyMs: number
  costUsd: number
}

const share = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole)

export function summarizeAnswers(attempts: AnswerAttempt[]): AnswerSummary {
  const onTopic = attempts.filter((a) => !a.offTopic)
  const offTopic = attempts.filter((a) => a.offTopic)
  const citations = attempts.reduce((sum, a) => sum + a.citations, 0)
  const latencies = attempts
    .filter((a) => a.outcome !== 'failed')
    .map((a) => a.latencyMs)
    .sort((a, b) => a - b)
  return {
    onTopicAnswers: onTopic.length,
    correct: share(onTopic.filter((a) => a.correct).length, onTopic.length),
    notFoundOnTopic: share(onTopic.filter((a) => a.outcome === 'not-found').length, onTopic.length),
    citationValidity: share(
      attempts.reduce((sum, a) => sum + a.validCitations, 0),
      citations
    ),
    offTopicAnswers: offTopic.length,
    notFoundOffTopic: share(
      offTopic.filter((a) => a.outcome === 'not-found').length,
      offTopic.length
    ),
    failures: attempts.filter((a) => a.outcome === 'failed').length,
    medianLatencyMs: latencies.length === 0 ? 0 : latencies[Math.floor((latencies.length - 1) / 2)],
    costUsd: attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0)
  }
}

export interface AskReport {
  generatedAt: string
  commit: string
  machine: string
  os: string
  whisperModel: string
  embeddingModel: string
  speakerSeparation: boolean
  meetings: number
  segments: number
  questions: number
  offTopicQuestions: number
  retrieval: RetrievalSummary
  retrievalPerQuestion: RetrievalOutcome[]
  /** The paid part; null when it was not run (no --yes). */
  answers: { model: string; runs: number; summary: AnswerSummary; attempts: AnswerAttempt[] } | null
}

const percent = (value: number): string => `${Math.round(value * 100)}%`

export function renderAskMarkdown(report: AskReport): string {
  const { retrieval, answers } = report
  const missed = report.retrievalPerQuestion.filter((o) => !o.offTopic && !o.found).map((o) => o.id)
  const leaked = report.retrievalPerQuestion
    .filter((o) => o.offTopic && o.segmentsSent > 0)
    .map((o) => `${o.id} (${o.segmentsSent})`)
  return [
    '# Ask eval',
    '',
    `Generated ${report.generatedAt} (commit ${report.commit}) on ${report.machine}, ${report.os}, by \`npm run eval:ask\`.`,
    '',
    `${report.questions} Questions written by hand in pt-BR about the ${report.meetings} synthetic ` +
      `meetings (${report.segments} Segments, transcribed with ${report.whisperModel}` +
      `${report.speakerSeparation ? ', Speakers told apart' : ''}), plus ${report.offTopicQuestions} ` +
      `off-topic Questions. Every Question is asked across all meetings at once, through the ` +
      `Meeting engine as the app asks it (search by meaning with ${report.embeddingModel}, fused ` +
      'with word search).',
    '',
    '## Retrieval (free)',
    '',
    'What each Question would send to the provider, read from the request the engine ' +
      'builds; no model is called. A Question counts as found when one of the Segments sent ' +
      'overlaps a turn that answers it.',
    '',
    '| Found | Segments sent (mean) | Prompt tokens (mean, estimated) | Off-topic Questions that sent nothing |',
    '| --- | --- | --- | --- |',
    `| ${percent(retrieval.recall)} | ${retrieval.meanSegmentsSent.toFixed(1)} | ~${Math.round(retrieval.meanPromptTokens).toLocaleString('en-US')} | ${retrieval.offTopicSentNothing} of ${retrieval.offTopicQuestions} |`,
    '',
    missed.length > 0 ? `Missed: ${missed.join(', ')}.` : 'Every Question was found.',
    leaked.length > 0
      ? `Off-topic Questions that still sent Segments: ${leaked.join(', ')}.`
      : 'No off-topic Question sent a Segment.',
    '',
    '## Answers (paid)',
    '',
    ...(answers
      ? [
          `${answers.runs} run${answers.runs === 1 ? '' : 's'} of every Question through OpenRouter ` +
            '(privacy routing on). Correct: the claims hold every content word of the expected ' +
            'answer (normalized as for WER, accents folded, 4-letter stems; synonyms miss, so it is ' +
            'a lower bound). Valid Citation: its Segment overlaps a turn that answers the Question.',
          '',
          '| Model | Correct | Valid Citations | "Not found" on topic | "Not found" off topic | Failures | Median latency | Cost |',
          '| --- | --- | --- | --- | --- | --- | --- | --- |',
          `| ${answers.model} | ${percent(answers.summary.correct)} | ${percent(answers.summary.citationValidity)} | ${percent(answers.summary.notFoundOnTopic)} | ${percent(answers.summary.notFoundOffTopic)} | ${answers.summary.failures} | ${(answers.summary.medianLatencyMs / 1000).toFixed(1)} s | $${answers.summary.costUsd.toFixed(4)} |`
        ]
      : [
          'Not run: it calls OpenRouter and costs money. `npm run eval:ask` prints its estimated ' +
            'cost; `OPENROUTER_API_KEY=… npm run eval:ask -- --yes` runs it.'
        ]),
    ''
  ].join('\n')
}
