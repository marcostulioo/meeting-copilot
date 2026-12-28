import type { Segment } from '../../engine/types'

/**
 * A Speaker run: one Speaker talking with only short pauses, drawn as a band of the live ribbon
 * and the Meeting ribbon. Not a Turn (GLOSSARY), the paragraph of the Final Transcript cut about
 * every minute: a run ends at the first pause of 2 s or more, however short it is.
 */
export interface SpeakerRun {
  speaker: string
  startMs: number
  endMs: number
}

/** A pause shorter than this between two Segments of the same Speaker keeps them one run. */
export const RUN_GAP_MS = 2_000

/**
 * The Segments as Speaker runs, in time order: consecutive Segments of one Speaker with only a
 * short pause between them make one run. Segments without a Speaker are left out.
 */
export function speakerRuns(segments: readonly Segment[]): SpeakerRun[] {
  const runs: SpeakerRun[] = []
  const timed = segments
    .filter((s): s is Segment & { speaker: string } => !!s.speaker)
    .sort((a, b) => a.startMs - b.startMs)
  for (const { speaker, startMs, endMs } of timed) {
    const last = runs.at(-1)
    if (last && last.speaker === speaker && startMs - last.endMs < RUN_GAP_MS) {
      last.endMs = Math.max(last.endMs, endMs)
    } else {
      runs.push({ speaker, startMs, endMs })
    }
  }
  return runs
}

/** Where a run sits on a ribbon `lengthMs` long, as percentages of its width. */
export function bandOf(run: SpeakerRun, lengthMs: number): { left: number; width: number } {
  if (lengthMs <= 0) return { left: 0, width: 0 }
  const left = (run.startMs / lengthMs) * 100
  return { left, width: Math.min(100 - left, ((run.endMs - run.startMs) / lengthMs) * 100) }
}
