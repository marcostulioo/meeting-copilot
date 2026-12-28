// Turns (GLOSSARY): consecutive Segments of one Speaker shown as one paragraph with one time,
// cut about every minute. The one grouping rule for the Final Transcript, shared by the Markdown
// export and the history window's Transcript tab.
import type { Channel, Segment } from './types'

/** A Turn is cut into paragraphs of about this long, each with its own time. */
export const MAX_TURN_MS = 60_000

/** Consecutive Segments of one Speaker, shown as one paragraph with one time in the margin. */
export interface Turn {
  /** The Speaker's name as the engine shows it; null when the voice is unknown. */
  speaker: string | null
  /** The Channel of its first Segment (the microphone is the User). */
  channel: Channel | null
  /** When its first Segment starts. */
  startMs: number
  segments: Segment[]
}

/**
 * The Final Transcript as Turns: a new Turn whenever the Speaker changes, or about every minute
 * of one Speaker talking, so each paragraph's time still says where it is.
 */
export function groupTurns(segments: readonly Segment[], maxMs = MAX_TURN_MS): Turn[] {
  const turns: Turn[] = []
  for (const segment of segments) {
    const last = turns.at(-1)
    if (last && last.speaker === segment.speaker && segment.startMs - last.startMs < maxMs) {
      last.segments.push(segment)
    } else {
      turns.push({
        speaker: segment.speaker,
        channel: segment.channel,
        startMs: segment.startMs,
        segments: [segment]
      })
    }
  }
  return turns
}
