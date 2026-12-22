// The diarization eval's results: per meeting, per clustering threshold, and the Markdown
// table committed next to the JSON.
import {
  diarizationErrorRate,
  sumDiarizationErrors,
  type DiarizationErrors,
  type DiarizationScore
} from './der'
import type { SegmentLabelScore } from './segment-labels'

/** One synthetic meeting separated at one clustering threshold. */
export interface MeetingSeparation {
  id: string
  durationMs: number
  /** Wall time of the separation: starting its process, loading the models, clustering. */
  separationMs: number
  /** Scored with the collar. */
  score: DiarizationScore
  /** Scored with no collar: every millisecond counts. */
  scoreWithoutCollar: DiarizationErrors
  /** Scored with the collar, forgiving voices the User can merge by naming them alike. */
  scoreAfterMerges: DiarizationErrors
  /** The transcript's Segments labeled from this separation's turns, as the engine labels them. */
  segmentLabels: SegmentLabelScore
}

/** Every meeting at one threshold. Rates pool all meetings (a long one weighs more). */
export interface ThresholdSummary {
  threshold: number
  meetings: number
  der: number
  /** Each DER component over the same reference speech: they add up to `der`. */
  missed: number
  falseAlarm: number
  confusion: number
  derWithoutCollar: number
  /** DER once split voices are merged: what renaming cannot fix. */
  derAfterMerges: number
  /** Meetings where the separation found exactly as many voices as there are Speakers. */
  exactSpeakerCount: number
  tooFewSpeakers: number
  tooManySpeakers: number
  /** Mean of |voices found − Speakers| per meeting. */
  speakerCountError: number
  /** Share of the Segments that got the right Speaker. */
  labelAccuracy: number
  /** Share of the Segments left without a Speaker (under 30% covered by one voice). */
  unlabeledShare: number
  /** Separation time ÷ audio duration. */
  realTimeFactor: number
}

const sum = <T>(items: T[], value: (item: T) => number): number =>
  items.reduce((total, item) => total + value(item), 0)

export function summarizeThreshold(
  threshold: number,
  meetings: MeetingSeparation[]
): ThresholdSummary {
  const errors = sumDiarizationErrors(meetings.map((m) => m.score))
  const rate = (ms: number): number => ms / errors.speechMs
  const countDifference = (m: MeetingSeparation): number =>
    m.score.hypothesisSpeakers - m.score.referenceSpeakers
  const segments = sum(meetings, (m) => m.segmentLabels.segments)
  return {
    threshold,
    meetings: meetings.length,
    der: diarizationErrorRate(errors),
    missed: rate(errors.missedMs),
    falseAlarm: rate(errors.falseAlarmMs),
    confusion: rate(errors.confusionMs),
    derWithoutCollar: diarizationErrorRate(
      sumDiarizationErrors(meetings.map((m) => m.scoreWithoutCollar))
    ),
    derAfterMerges: diarizationErrorRate(
      sumDiarizationErrors(meetings.map((m) => m.scoreAfterMerges))
    ),
    exactSpeakerCount: meetings.filter((m) => countDifference(m) === 0).length,
    tooFewSpeakers: meetings.filter((m) => countDifference(m) < 0).length,
    tooManySpeakers: meetings.filter((m) => countDifference(m) > 0).length,
    speakerCountError: sum(meetings, (m) => Math.abs(countDifference(m))) / meetings.length,
    labelAccuracy: sum(meetings, (m) => m.segmentLabels.correct) / segments,
    unlabeledShare: sum(meetings, (m) => m.segmentLabels.unlabeled) / segments,
    realTimeFactor: sum(meetings, (m) => m.separationMs) / sum(meetings, (m) => m.durationMs)
  }
}

/**
 * The threshold with the lowest DER, as the table shows it (to a tenth of a point); among
 * equals, the one that misjudges the Speaker count least, then the first.
 */
export function lowestDerThreshold(summaries: ThresholdSummary[]): number {
  if (summaries.length === 0) throw new Error('The sweep has no threshold to choose from')
  const shown = (s: ThresholdSummary): number => Math.round(s.der * 1000)
  const [best] = [...summaries].sort(
    (a, b) => shown(a) - shown(b) || a.speakerCountError - b.speakerCountError
  )
  return best.threshold
}

export interface DerReport {
  /** ISO 8601. */
  generatedAt: string
  commit: string
  machine: string
  os: string
  collarMs: number
  /** The Whisper model that transcribed the Segments. */
  whisperModel: string
  /** The engine's default clustering threshold when the eval ran. */
  engineDefault: number
  lowestDer: number
  /** What the dataset cannot show, printed above the table. */
  caveat: string
  meetings: { id: string; durationMs: number; speakers: number; voices: string[] }[]
  /** The Segments' labels as the app stored them, importing through the engine. */
  endToEnd: SegmentLabelScore & { threshold: number }
  summaries: ThresholdSummary[]
  runs: { threshold: number; meetings: MeetingSeparation[] }[]
}

const percent = (rate: number): string => `${(rate * 100).toFixed(1)}%`

/** The Markdown version of the results, committed next to the JSON. */
export function renderDerMarkdown(report: DerReport): string {
  const notes = (threshold: number): string => {
    const marks = [
      threshold === report.engineDefault && 'default',
      threshold === report.lowestDer && 'lowest DER'
    ].filter(Boolean)
    return marks.length ? `${threshold} (${marks.join(', ')})` : String(threshold)
  }
  const { endToEnd } = report
  const audioMs = sum(report.meetings, (m) => m.durationMs)
  const thresholds = report.runs.map((r) => r.threshold)
  return [
    '# Diarization eval results',
    '',
    `Generated by \`npm run eval:der\` on ${report.generatedAt.slice(0, 10)} at commit \`${report.commit}\`, ` +
      `on ${report.machine} with ${report.os}.`,
    `${report.meetings.length} synthetic meetings, ${(audioMs / 60_000).toFixed(1)} min of audio, ` +
      `${sum(report.meetings, (m) => m.speakers)} Speakers in all. ` +
      `DER is scored with a ${report.collarMs} ms collar around each reference turn boundary, ` +
      'with overlapped speech scored (the meetings have none). ' +
      `Segments are transcribed by ${report.whisperModel} and labeled as the engine labels them.`,
    '"DER after merges" maps each voice found to the Speaker it agrees with longest, even if another voice maps there too: ' +
      'the error left once the User gives the voices that are one person the same name. Merged Speakers are never forgiven.',
    '',
    `Caveat: ${report.caveat}`,
    '',
    '| Threshold | DER | Missed | False alarm | Confusion | DER without collar | DER after merges | Exact Speaker count | Too few / too many | Speaker count error | Segments right | Segments unlabeled | Real-time factor |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.summaries.map(
      (s) =>
        `| ${notes(s.threshold)} | ${percent(s.der)} | ${percent(s.missed)} | ${percent(s.falseAlarm)} | ` +
        `${percent(s.confusion)} | ${percent(s.derWithoutCollar)} | ${percent(s.derAfterMerges)} | ${s.exactSpeakerCount}/${s.meetings} | ` +
        `${s.tooFewSpeakers} / ${s.tooManySpeakers} | ${s.speakerCountError.toFixed(2)} | ${percent(s.labelAccuracy)} | ` +
        `${percent(s.unlabeledShare)} | ${s.realTimeFactor.toFixed(3)} |`
    ),
    '',
    '## End to end',
    '',
    `Imported through the Meeting engine at its default threshold (${endToEnd.threshold}): ` +
      `${endToEnd.correct} of ${endToEnd.segments} Segments got the right Speaker ` +
      `(${percent(endToEnd.correct / endToEnd.segments)}), ` +
      `${endToEnd.unlabeled} ${endToEnd.unlabeled === 1 ? 'was' : 'were'} left without one.`,
    '',
    '## DER per meeting',
    '',
    'Voices found in parentheses.',
    '',
    `| Meeting | Speakers | Voices | ${thresholds.join(' | ')} |`,
    `| --- | ---: | --- | ${thresholds.map(() => '---:').join(' | ')} |`,
    ...report.meetings.map((m) => {
      const cells = report.runs.map((r) => {
        const separation = r.meetings.find((s) => s.id === m.id)
        return separation
          ? `${percent(diarizationErrorRate(separation.score))} (${separation.score.hypothesisSpeakers})`
          : '–'
      })
      return `| ${m.id} | ${m.speakers} | ${m.voices.join(', ')} | ${cells.join(' | ')} |`
    }),
    ''
  ].join('\n')
}
