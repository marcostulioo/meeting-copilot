import type { SpeakerTurn } from './diarization-protocol'

/** The least share of a Segment its Speaker's turns must cover for the label to be trusted. */
const MIN_OVERLAP_SHARE = 0.3

interface TimedSegment {
  id: number
  startMs: number
  endMs: number
}

/**
 * Gives each Segment the Speaker whose diarization turns overlap it the most, labeled
 * "Speaker 1", "Speaker 2"… in order of first appearance in the transcript. Segments with no
 * reliable overlap get no label. Returns the label of each labeled Segment by its ID.
 */
export function labelSegments(segments: TimedSegment[], turns: SpeakerTurn[]): Map<number, string> {
  const labelByCluster = new Map<number, string>()
  const labelBySegment = new Map<number, string>()
  for (const segment of [...segments].sort((a, b) => a.startMs - b.startMs || a.id - b.id)) {
    const overlapBySpeaker = new Map<number, number>()
    for (const turn of turns) {
      const overlap = Math.min(segment.endMs, turn.endMs) - Math.max(segment.startMs, turn.startMs)
      if (overlap > 0) {
        overlapBySpeaker.set(turn.speaker, (overlapBySpeaker.get(turn.speaker) ?? 0) + overlap)
      }
    }
    let best: { speaker: number; overlap: number } | undefined
    for (const [speaker, overlap] of overlapBySpeaker) {
      if (!best || overlap > best.overlap) best = { speaker, overlap }
    }
    const duration = segment.endMs - segment.startMs
    if (!best || best.overlap < duration * MIN_OVERLAP_SHARE) continue
    if (!labelByCluster.has(best.speaker)) {
      labelByCluster.set(best.speaker, `Speaker ${labelByCluster.size + 1}`)
    }
    labelBySegment.set(segment.id, labelByCluster.get(best.speaker)!)
  }
  return labelBySegment
}
