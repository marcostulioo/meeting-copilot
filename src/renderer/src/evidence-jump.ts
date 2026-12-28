import type { Segment } from '../../engine/types'

/**
 * Where to jump in a Meeting's Final Transcript: the Segments a claim cites (a Summary item, a
 * ribbon tick) or a moment of the Meeting (a deep link's `?t=`).
 */
export type JumpTarget = { segmentIds: readonly number[] } | { atMs: number }

/**
 * The Segments a jump highlights, in transcript order; the first one is scrolled to and focused.
 * Cited Segments the transcript no longer has (it was transcribed again) are left out. A moment
 * lands on the Segment being said then, else the one said just before it (a silence), else the
 * first Segment. Empty when there is nothing to land on.
 */
export function segmentsAt(transcript: readonly Segment[], target: JumpTarget): number[] {
  if ('segmentIds' in target) return citedSegments(transcript, target.segmentIds).map((s) => s.id)
  const { atMs } = target
  const during = transcript.find((s) => s.startMs <= atMs && atMs < s.endMs)
  if (during) return [during.id]
  const before = transcript.filter((s) => s.startMs <= atMs).at(-1)
  const landing = before ?? transcript[0]
  return landing ? [landing.id] : []
}

/** The Segments with these IDs, in transcript order, skipping IDs the transcript doesn't have. */
export function citedSegments(transcript: readonly Segment[], ids: readonly number[]): Segment[] {
  const cited = new Set(ids)
  return transcript.filter((s) => cited.has(s.id))
}
