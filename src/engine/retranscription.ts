// What a re-transcribed Meeting carries over from its previous Final Transcript: the names the
// User gave its Speakers and the evidence of its Summary. The new Segments are cut and numbered
// differently, and Speaker separation numbers voices by first appearance among them, so both
// are matched by time: the same stretch of audio is the same voice, and says the same thing.
import type { Channel } from './types'

/** A Segment of either transcript, with its Speaker label as stored (not as the User named it). */
export interface LabeledSegment {
  id: number
  channel: Channel | null
  label: string | null
  startMs: number
  endMs: number
}

const overlapMs = (a: LabeledSegment, b: LabeledSegment): number =>
  Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs))

/**
 * The names to give the new transcript's labels: each old label's name goes to the new label
 * whose Segments on the same Channel overlap its Segments the longest, best matches first, one
 * new label per old label and the other way round. A name whose Segments no longer overlap any
 * labeled Segment (the new model did not hear that Speaker, or left them unlabeled) is dropped.
 */
export function carrySpeakerNames(
  names: Map<string, string>,
  oldSegments: LabeledSegment[],
  newSegments: LabeledSegment[]
): Map<string, string> {
  const overlapByPair = new Map<string, { from: string; to: string; ms: number }>()
  for (const old of oldSegments) {
    if (old.label === null || !names.has(old.label)) continue
    for (const next of newSegments) {
      const ms = next.label === null || next.channel !== old.channel ? 0 : overlapMs(old, next)
      if (ms === 0) continue
      const key = JSON.stringify([old.label, next.label])
      const pair = overlapByPair.get(key) ?? { from: old.label, to: next.label!, ms: 0 }
      pair.ms += ms
      overlapByPair.set(key, pair)
    }
  }
  const carried = new Map<string, string>()
  const taken = new Set<string>()
  for (const { from, to } of [...overlapByPair.values()].sort((a, b) => b.ms - a.ms)) {
    if (taken.has(from) || carried.has(to)) continue
    taken.add(from)
    carried.set(to, names.get(from)!)
  }
  return carried
}

/**
 * The new Segment each old one's evidence moves to: the one of the same Channel it overlaps the
 * longest. An old Segment no new one overlaps (its speech is gone) is left out.
 */
export function moveEvidence(
  oldSegments: LabeledSegment[],
  newSegments: LabeledSegment[]
): (oldId: number) => number | undefined {
  const byId = new Map(oldSegments.map((segment) => [segment.id, segment]))
  return (oldId) => {
    const old = byId.get(oldId)
    if (!old) return undefined
    let best: { id: number; ms: number } | undefined
    for (const next of newSegments) {
      const ms = next.channel === old.channel ? overlapMs(old, next) : 0
      if (ms > 0 && (!best || ms > best.ms)) best = { id: next.id, ms }
    }
    return best?.id
  }
}
