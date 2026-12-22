// How often a Meeting's Segments end up with the right Speaker: what the User sees, as opposed
// to DER, which scores the separation's own turns.
import type { Turn } from './der'
import { maximumWeightMatching } from './matching'

/** A Segment of the Final Transcript, with the Speaker label it got (null: none). */
export interface LabeledSegment {
  speaker: string | null
  startMs: number
  endMs: number
}

export interface SegmentLabelScore {
  /** Segments scored: those that overlap some reference speech. */
  segments: number
  /** Segments whose label stands for the voice that says most of them. */
  correct: number
  /** Segments left without a label (no voice covered enough of them); counted wrong. */
  unlabeled: number
}

/** The reference Speaker who says most of a time range, if anybody speaks in it. */
function mainSpeaker(reference: Turn[], startMs: number, endMs: number): string | undefined {
  const spoken = new Map<string, number>()
  for (const turn of reference) {
    const overlap = Math.min(endMs, turn.endMs) - Math.max(startMs, turn.startMs)
    if (overlap > 0) spoken.set(turn.speaker, (spoken.get(turn.speaker) ?? 0) + overlap)
  }
  let main: [string, number] | undefined
  for (const entry of spoken) if (!main || entry[1] > main[1]) main = entry
  return main?.[0]
}

/**
 * Judges each Segment by the reference Speaker who says most of it, after mapping each label
 * to at most one reference Speaker: the mapping that gets the most Segments right.
 */
export function scoreSegmentLabels(
  segments: LabeledSegment[],
  reference: Turn[]
): SegmentLabelScore {
  const scored = segments.flatMap((segment) => {
    const truth = mainSpeaker(reference, segment.startMs, segment.endMs)
    return truth === undefined ? [] : [{ label: segment.speaker, truth }]
  })
  const labels = [...new Set(scored.flatMap((s) => (s.label === null ? [] : [s.label])))]
  const speakers = [...new Set(scored.map((s) => s.truth))]
  const agreeing = labels.map((label) =>
    speakers.map((truth) => scored.filter((s) => s.label === label && s.truth === truth).length)
  )
  const correct = maximumWeightMatching(agreeing).reduce(
    (total, [label, truth]) => total + agreeing[label][truth],
    0
  )
  return {
    segments: scored.length,
    correct,
    unlabeled: scored.filter((s) => s.label === null).length
  }
}
