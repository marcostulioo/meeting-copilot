// Scores one generated Summary of a synthetic meeting against its ground truth: which expected
// Decisions, Action Items and Open Questions it found (evals/lib/item-matching.ts), whether
// the found Action Items name the right owner and due date, and whether each found item's
// evidence Segments are where the meeting actually said it. Documented in evals/README.md.
import type { GeneratedActionItem, Segment, SummaryItem } from '../../src/engine/types'
import type { ExpectedItem, MeetingGroundTruth } from './ground-truth'
import { dice, itemTokens, matchItems } from './item-matching'
import { normalizeForWer } from './normalize'

/** The items of a generated Summary. */
export interface GeneratedItems {
  decisions: SummaryItem[]
  actionItems: GeneratedActionItem[]
  openQuestions: SummaryItem[]
}

/** A Summary the engine stored, or the reason it gave for not storing one. */
export type SummaryOutcome = { ok: true; summary: GeneratedItems } | { ok: false; reason: string }

/**
 * Why a Summary failed: the model's answer was not a valid Summary ("schema": invalid JSON,
 * wrong shape, evidence citing Segments that do not exist) or the provider did not give one
 * ("provider": HTTP error, timeout, network, empty message).
 */
export type FailureKind = 'schema' | 'provider'

export const CATEGORIES = ['decisions', 'actionItems', 'openQuestions'] as const
export type Category = (typeof CATEGORIES)[number]

export interface CategoryCounts {
  /** Items the ground truth expects. */
  expected: number
  /** Items the Summary has. */
  generated: number
  /** Expected items the Summary has, paired one to one. */
  matched: number
}

/** How many of `total` checked things were right. */
export interface Tally {
  correct: number
  total: number
}

/** A pair of expected and generated item, with what was checked about it. */
export interface MatchedItem {
  category: Category
  expected: string
  generated: string
  similarity: number
  /** At least one evidence Segment overlaps a turn the ground truth gives as evidence. */
  evidenceValid: boolean
  /** Action Items only. */
  ownerCorrect?: boolean
  dueDateCorrect?: boolean
}

export interface MeetingScore {
  meetingId: string
  failure: { kind: FailureKind; reason: string } | null
  decisions: CategoryCounts
  actionItems: CategoryCounts
  openQuestions: CategoryCounts
  /** Over the matched Action Items. */
  owner: Tally
  dueDate: Tally
  /** Over all matched items. */
  evidence: Tally
  matches: MatchedItem[]
}

const SCHEMA_FAILURES = [
  'returned invalid JSON',
  'does not match the expected shape',
  'cites Segments that are not in this Meeting'
]

export function classifyFailure(reason: string): FailureKind {
  return SCHEMA_FAILURES.some((text) => reason.includes(text)) ? 'schema' : 'provider'
}

/** The 1-based positions of the turns a Segment overlaps in time. */
export function turnsOfSegment(segment: Segment, truth: MeetingGroundTruth): number[] {
  return truth.turns.flatMap((turn, index) =>
    segment.startMs < turn.endMs && turn.startMs < segment.endMs ? [index + 1] : []
  )
}

function evidenceValid(
  segmentIds: number[],
  expected: ExpectedItem,
  segments: Segment[],
  truth: MeetingGroundTruth
): boolean {
  const turns = new Set(
    segments
      .filter((segment) => segmentIds.includes(segment.id))
      .flatMap((segment) => turnsOfSegment(segment, truth))
  )
  return expected.evidenceTurns.some((turn) => turns.has(turn))
}

const folded = (text: string): string[] => normalizeForWer(text, { removeDiacritics: true })

/**
 * The owner is right when both say nobody, or when the generated owner names the expected
 * Speaker (by the name the dialogue uses, e.g. "Fábio" in "Fábio Souza", or by id).
 */
export function ownerCorrect(
  expectedOwner: string | null,
  generatedOwner: string | null,
  truth: MeetingGroundTruth
): boolean {
  if (expectedOwner === null || generatedOwner === null) return expectedOwner === generatedOwner
  const speaker = truth.speakers.find((s) => s.id === expectedOwner)
  const names = new Set([...folded(expectedOwner), ...folded(speaker?.name ?? '')])
  return folded(generatedOwner).some((word) => names.has(word))
}

/** A whole word, accents included (`\b` only knows ASCII letters). */
const word = (words: string): RegExp => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'giu')

/**
 * The content words of a due date, with the same date said the same way: "semana que vem" is
 * "próxima semana", "final" is "fim", and the "dia" of "dia 15", the time of day and "nesta"
 * say nothing about which day it is.
 */
const dueDateTokens = (text: string): Set<string> =>
  itemTokens(
    text
      .replace(word('que vem'), 'próxima')
      .replace(word('final'), 'fim')
      .replace(word('dia|manhã|tarde|noite|nesta|neste|nessa|nesse'), ' ')
  )

/**
 * The due date is right when both say none, or when both name the same day with the same
 * words once normalized: "quarta" for "quarta-feira", "hoje" for "hoje à tarde", "próxima
 * semana" for "semana que vem". Sharing a word is not enough ("próxima segunda" is not
 * "próxima sexta-feira"). A date the model worked out ("2026-01-15" for "dia 15") counts as
 * wrong: the meeting never said it.
 */
export function dueDateCorrect(expected: string | null, generated: string | null): boolean {
  if (expected === null || generated === null) return expected === generated
  return dice(dueDateTokens(expected), dueDateTokens(generated)) === 1
}

const counts = (expected: number, generated: number, matched: number): CategoryCounts => ({
  expected,
  generated,
  matched
})

export function scoreSummary(
  truth: MeetingGroundTruth,
  segments: Segment[],
  outcome: SummaryOutcome
): MeetingScore {
  const generated: GeneratedItems = outcome.ok
    ? outcome.summary
    : { decisions: [], actionItems: [], openQuestions: [] }
  const score: MeetingScore = {
    meetingId: truth.id,
    failure: outcome.ok ? null : { kind: classifyFailure(outcome.reason), reason: outcome.reason },
    decisions: counts(truth.decisions.length, generated.decisions.length, 0),
    actionItems: counts(truth.actionItems.length, generated.actionItems.length, 0),
    openQuestions: counts(truth.openQuestions.length, generated.openQuestions.length, 0),
    owner: { correct: 0, total: 0 },
    dueDate: { correct: 0, total: 0 },
    evidence: { correct: 0, total: 0 },
    matches: []
  }

  for (const category of CATEGORIES) {
    const expectedItems: ExpectedItem[] = truth[category]
    const generatedItems: SummaryItem[] = generated[category]
    const matches = matchItems(
      expectedItems.map((item) => item.text),
      generatedItems.map((item) => item.text)
    )
    score[category].matched = matches.length
    for (const match of matches) {
      const expected = expectedItems[match.expected]
      const item = generatedItems[match.generated]
      const matched: MatchedItem = {
        category,
        expected: expected.text,
        generated: item.text,
        similarity: match.similarity,
        evidenceValid: evidenceValid(item.evidenceSegmentIds, expected, segments, truth)
      }
      tally(score.evidence, matched.evidenceValid)
      if (category === 'actionItems') {
        const expectedAction = truth.actionItems[match.expected]
        const action = generated.actionItems[match.generated]
        matched.ownerCorrect = ownerCorrect(expectedAction.owner, action.owner, truth)
        matched.dueDateCorrect = dueDateCorrect(expectedAction.dueDate, action.dueDate)
        tally(score.owner, matched.ownerCorrect)
        tally(score.dueDate, matched.dueDateCorrect)
      }
      score.matches.push(matched)
    }
  }
  return score
}

function tally(into: Tally, correct: boolean): void {
  into.total++
  if (correct) into.correct++
}
