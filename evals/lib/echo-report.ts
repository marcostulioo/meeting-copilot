// Scores the echo rule on the echo fixture: which "Me" Segments are the User and which are the
// call coming back through the microphone, how many of each the rule drops, and the WER of "Me".
import { echoSimilarity, isEcho, type EchoRule, type Segment } from '../../src/engine'
import type { OthersSpeech, UserSpeech } from './echo-fixture'
import { normalizeForWer } from './normalize'
import { countWordErrors, sumWordErrors, wordErrorRate, type WordErrors } from './wer'

/** How far around a "Me" Segment the fixture's speech is looked for when labeling it. */
const LABEL_WINDOW_MS = 1_000

/** What the echo report needs of a Segment of the Final Transcript. */
export type TranscriptSegment = Pick<Segment, 'channel' | 'startMs' | 'endMs' | 'text'>

/** One meeting of one scenario, as the engine transcribed it. */
export interface EchoMeetingRun {
  meeting: string
  userSpeech: UserSpeech[]
  othersSpeech: OthersSpeech[]
  /** The Final Transcript, both Channels. */
  segments: TranscriptSegment[]
}

export type MicSegmentKind = 'user' | 'echo'

/** How many of the Segment's words `speech` around it says, in the same order. */
const wordsSaidBy = (
  segment: TranscriptSegment,
  speech: { startMs: number; endMs: number; text: string }[]
): number => {
  const { words, similarity } = echoSimilarity(segment, speech, LABEL_WINDOW_MS)
  return Math.round(words * similarity)
}

/**
 * Who a "Me" Segment really is, from what the fixture says around it: the User when the User's
 * script explains at least as many of its words as the other Speakers' script, echo otherwise.
 * A Segment that mixes both counts as the User's, so dropping it counts against the rule.
 */
export function kindOf(
  segment: TranscriptSegment,
  run: Pick<EchoMeetingRun, 'userSpeech' | 'othersSpeech'>
): MicSegmentKind {
  return wordsSaidBy(segment, run.userSpeech) >= wordsSaidBy(segment, run.othersSpeech)
    ? 'user'
    : 'echo'
}

export interface RuleOutcome {
  /** "Me" Segments of each kind, before the rule. */
  userSegments: number
  echoSegments: number
  /** Dropped by the rule. */
  echoDropped: number
  userDropped: number
  /** The User's Segments the rule dropped, to read them. */
  userDroppedTexts: string[]
  /** "Me" against what the User said, before and after the rule. */
  errorsBefore: WordErrors
  errorsAfter: WordErrors
  werBefore: number
  werAfter: number
}

const meText = (segments: TranscriptSegment[]): string[] =>
  normalizeForWer(
    segments
      .filter((s) => s.channel === 'microphone')
      .map((s) => s.text)
      .join(' ')
  )

/** The "Me" Segments of a run against everything the User said. */
const meErrors = (run: EchoMeetingRun, segments: TranscriptSegment[]): WordErrors =>
  countWordErrors(normalizeForWer(run.userSpeech.map((u) => u.text).join(' ')), meText(segments))

/** What the engine kept, with echo removal on: "Me" Segments by kind, and the WER of "Me". */
export interface EngineOutcome {
  userSegmentsKept: number
  echoSegmentsKept: number
  errors: WordErrors
  wer: number
}

export function engineOutcome(runs: EchoMeetingRun[]): EngineOutcome {
  let [userSegmentsKept, echoSegmentsKept] = [0, 0]
  for (const run of runs) {
    for (const segment of run.segments.filter((s) => s.channel === 'microphone')) {
      if (kindOf(segment, run) === 'user') userSegmentsKept++
      else echoSegmentsKept++
    }
  }
  const errors = sumWordErrors(runs.map((run) => meErrors(run, run.segments)))
  return { userSegmentsKept, echoSegmentsKept, errors, wer: wordErrorRate(errors) }
}

/** What `rule` does to the "Me" Segments of every run. */
export function applyRule(runs: EchoMeetingRun[], rule: EchoRule): RuleOutcome {
  let [userSegments, echoSegments, echoDropped, userDropped] = [0, 0, 0, 0]
  const userDroppedTexts: string[] = []
  const before: WordErrors[] = []
  const after: WordErrors[] = []
  for (const run of runs) {
    const system = run.segments.filter((s) => s.channel === 'system')
    const kept: TranscriptSegment[] = []
    for (const segment of run.segments) {
      if (segment.channel !== 'microphone') continue
      const kind = kindOf(segment, run)
      const dropped = isEcho(segment, system, rule)
      if (kind === 'user') userSegments++
      else echoSegments++
      if (dropped && kind === 'user') {
        userDropped++
        userDroppedTexts.push(`${run.meeting}: ${segment.text.trim()}`)
      }
      if (dropped && kind === 'echo') echoDropped++
      if (!dropped) kept.push(segment)
    }
    before.push(meErrors(run, run.segments))
    after.push(meErrors(run, kept))
  }
  const errorsBefore = sumWordErrors(before)
  const errorsAfter = sumWordErrors(after)
  return {
    userSegments,
    echoSegments,
    echoDropped,
    userDropped,
    userDroppedTexts,
    errorsBefore,
    errorsAfter,
    werBefore: wordErrorRate(errorsBefore),
    werAfter: wordErrorRate(errorsAfter)
  }
}

/** Similarity of each "Me" Segment to the system audio, by kind: where a threshold can go. */
export interface SimilaritySample {
  meeting: string
  kind: MicSegmentKind
  words: number
  similarity: number
  text: string
}

export function similarities(runs: EchoMeetingRun[], toleranceMs: number): SimilaritySample[] {
  return runs.flatMap((run) => {
    const system = run.segments.filter((s) => s.channel === 'system')
    return run.segments
      .filter((s) => s.channel === 'microphone')
      .map((segment) => ({
        meeting: run.meeting,
        kind: kindOf(segment, run),
        ...echoSimilarity(segment, system, toleranceMs),
        text: segment.text.trim()
      }))
  })
}

export interface ScenarioResult {
  scenario: string
  /** e.g. "−20 dB, 50 ms late" or "headphones". */
  description: string
  /** The engine itself with echo removal on: a second Whisper pass over the same audio. */
  engine: EngineOutcome
  /** The default rule replayed over the transcript the engine made with echo removal off. */
  rule: RuleOutcome
}

export interface SweepRow {
  rule: EchoRule
  /** Over every scenario with echo. */
  echoDropped: number
  echoSegments: number
  /** Over every scenario, headphones too. */
  userDropped: number
  userSegments: number
}

/** Each rule in `rules` over every scenario's runs. */
export function sweep(
  runsByScenario: { echo: boolean; runs: EchoMeetingRun[] }[],
  rules: EchoRule[]
): SweepRow[] {
  return rules.map((rule) => {
    const row: SweepRow = { rule, echoDropped: 0, echoSegments: 0, userDropped: 0, userSegments: 0 }
    for (const { echo, runs } of runsByScenario) {
      const outcome = applyRule(runs, rule)
      if (echo) {
        row.echoDropped += outcome.echoDropped
        row.echoSegments += outcome.echoSegments
      }
      row.userDropped += outcome.userDropped
      row.userSegments += outcome.userSegments
    }
    return row
  })
}

export interface EchoReport {
  generatedAt: string
  commit: string
  machine: string
  os: string
  model: string
  meetings: number
  overlaps: number
  defaultRule: EchoRule
  scenarios: ScenarioResult[]
  sweep: SweepRow[]
  /** Where the threshold can go, at the default rule's tolerance and minimum words. */
  margins: Margins
}

export interface Margins {
  /** The User's Segment most similar to the system audio around it. */
  highestUser: SimilaritySample | null
  /** Echo Segments (with enough words) scoring above it, out of all echo Segments. */
  echoAbove: number
  echoTotal: number
}

/** Among the Segments with at least `minWords` words. */
export function margins(samples: SimilaritySample[], minWords: number): Margins {
  const long = samples.filter((s) => s.words >= minWords)
  const highestUser = long
    .filter((s) => s.kind === 'user')
    .reduce<SimilaritySample | null>(
      (best, s) => (best === null || s.similarity > best.similarity ? s : best),
      null
    )
  const echoes = samples.filter((s) => s.kind === 'echo')
  return {
    highestUser,
    echoAbove: long.filter(
      (s) => s.kind === 'echo' && s.similarity > (highestUser?.similarity ?? -1)
    ).length,
    echoTotal: echoes.length
  }
}

const percent = (value: number): string => `${(value * 100).toFixed(1)}%`
const ruleText = (rule: EchoRule): string =>
  `similarity ≥ ${rule.minSimilarity}, ≥ ${rule.minWords} words, ±${rule.toleranceMs} ms`
const wer = (rate: number, e: WordErrors): string =>
  `${percent(rate)} (${e.insertions} / ${e.deletions})`
const sweepCell = (row: SweepRow): string => `${row.echoDropped} / ${row.userDropped}`

export function renderEchoMarkdown(report: EchoReport): string {
  const rule = report.defaultRule
  const lines = [
    '# Echo eval results',
    '',
    `Generated by \`npm run eval:echo\` on ${report.generatedAt.slice(0, 10)} at commit \`${report.commit}\`, on ${report.machine} with ${report.os}.`,
    `${report.meetings} synthetic meetings recorded as live Meetings (their first Speaker is the User), ${report.overlaps} moments where the User talks over someone, transcribed by ${report.model}.`,
    `Default rule: ${ruleText(rule)}.`,
    '',
    '## Before and after, per scenario',
    '',
    '"Me" Segments are labeled from the scripts: the User\'s when the User\'s lines (within 1 s) explain at least as many of their words as the other Speakers\' lines, echo otherwise; a tie (e.g. a Segment mixing both) counts as the User\'s. WER of "Me" compares the "Me" Segments with everything the User said: echo shows up as insertions, User speech dropped as deletions. "Before" is the engine with echo removal off; "dropped" replays the default rule over that transcript; "engine, on" is a second run of the engine with echo removal on (a separate Whisper pass, so it can differ slightly).',
    '',
    '| Scenario | "Me" Segments before (User / echo) | Echo dropped | User dropped | WER of "Me" before (ins. / del.) | Engine, on: "Me" kept (User / echo) | WER of "Me", engine on (ins. / del.) |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |'
  ]
  for (const s of report.scenarios) {
    const r = s.rule
    lines.push(
      `| ${s.description} | ${r.userSegments} / ${r.echoSegments} | ${r.echoDropped} of ${r.echoSegments} | ${r.userDropped} of ${r.userSegments} | ${wer(r.werBefore, r.errorsBefore)} | ${s.engine.userSegmentsKept} / ${s.engine.echoSegmentsKept} | ${wer(s.engine.wer, s.engine.errors)} |`
    )
  }
  const dropped = report.scenarios.flatMap((s) =>
    s.rule.userDroppedTexts.map((t) => `${s.scenario}: ${t}`)
  )
  lines.push(
    '',
    dropped.length
      ? `User Segments the default rule dropped:\n\n${dropped.map((t) => `- ${t}`).join('\n')}`
      : "The default rule dropped none of the User's Segments."
  )
  const { highestUser, echoAbove, echoTotal } = report.margins
  lines.push(
    '',
    '## Choosing the threshold',
    '',
    highestUser
      ? `Among Segments of at least ${rule.minWords} words (±${rule.toleranceMs} ms), the User's most similar to the system audio scores ${highestUser.similarity.toFixed(2)} ("${highestUser.text}", ${highestUser.meeting}); ${echoAbove} of the ${echoTotal} echo Segments score above it.`
      : 'No User Segment was scored.',
    '',
    `Each cell: echo Segments dropped (over the scenarios with echo, out of ${report.sweep[0]?.echoSegments ?? 0}) / User Segments dropped (over every scenario, headphones too, out of ${report.sweep[0]?.userSegments ?? 0}), at ±${rule.toleranceMs} ms.`,
    ''
  )
  const atTolerance = report.sweep.filter((r) => r.rule.toleranceMs === rule.toleranceMs)
  const similarities = [...new Set(atTolerance.map((r) => r.rule.minSimilarity))].sort(
    (a, b) => a - b
  )
  const minWords = [...new Set(atTolerance.map((r) => r.rule.minWords))].sort((a, b) => a - b)
  const mark = (value: number, chosen: number): string =>
    value === chosen ? `**${value}**` : String(value)
  lines.push(
    `| Similarity ≥ | ${minWords.map((w) => `${mark(w, rule.minWords)} words`).join(' | ')} |`,
    `| ---: | ${minWords.map(() => '---:').join(' | ')} |`
  )
  for (const similarity of similarities) {
    const cells = minWords.map((w) => {
      const row = atTolerance.find(
        (r) => r.rule.minSimilarity === similarity && r.rule.minWords === w
      )
      return row ? sweepCell(row) : '–'
    })
    lines.push(`| ${mark(similarity, rule.minSimilarity)} | ${cells.join(' | ')} |`)
  }
  const otherTolerances = report.sweep.filter((r) => r.rule.toleranceMs !== rule.toleranceMs)
  if (otherTolerances.length) {
    lines.push(
      '',
      `Time tolerance, at similarity ≥ ${rule.minSimilarity} and ≥ ${rule.minWords} words:`,
      '',
      '| Tolerance | Echo dropped / User dropped |',
      '| ---: | ---: |',
      ...otherTolerances.map((r) => `| ${r.rule.toleranceMs} ms | ${sweepCell(r)} |`)
    )
  }
  return `${lines.join('\n')}\n`
}
