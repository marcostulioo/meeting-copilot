import type { Segment } from '../../engine/types'

/** One Speaker's stretch of the Meeting: a band of the live ribbon (and later the Meeting ribbon). */
export interface SpeakerTurn {
  speaker: string
  startMs: number
  endMs: number
}

/** A pause shorter than this between two Segments of the same Speaker keeps them one turn. */
export const TURN_GAP_MS = 2_000

/**
 * The Segments as Speaker turns, in time order: consecutive Segments of one Speaker with only a
 * short pause between them make one turn. Segments without a Speaker are left out.
 */
export function speakerTurns(segments: readonly Segment[]): SpeakerTurn[] {
  const turns: SpeakerTurn[] = []
  const timed = segments
    .filter((s): s is Segment & { speaker: string } => !!s.speaker)
    .sort((a, b) => a.startMs - b.startMs)
  for (const { speaker, startMs, endMs } of timed) {
    const last = turns.at(-1)
    if (last && last.speaker === speaker && startMs - last.endMs < TURN_GAP_MS) {
      last.endMs = Math.max(last.endMs, endMs)
    } else {
      turns.push({ speaker, startMs, endMs })
    }
  }
  return turns
}

/** Where a turn sits on a ribbon `lengthMs` long, as percentages of its width. */
export function bandOf(turn: SpeakerTurn, lengthMs: number): { left: number; width: number } {
  if (lengthMs <= 0) return { left: 0, width: 0 }
  const left = (turn.startMs / lengthMs) * 100
  return { left, width: Math.min(100 - left, ((turn.endMs - turn.startMs) / lengthMs) * 100) }
}
