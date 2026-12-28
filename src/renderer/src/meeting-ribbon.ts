import type { Segment, Summary, SummaryItem } from '../../engine/types'
import { citedSegments, type JumpTarget } from './evidence-jump'
import { formatTimestamp } from './format'
import { speakerTurns, type SpeakerTurn } from './speaker-turns'

// The Meeting ribbon (ticket 39): a thin timeline of the whole Meeting at the top of its detail,
// one band per Speaker turn and a tick wherever a claim of the Summary takes its evidence (and
// wherever the User marked a moment). Pure functions of the Meeting; MeetingRibbon.tsx draws it.

/** What a tick stands for: a claim of the Summary, or a moment the User marked. */
export type TickKind = 'decision' | 'action-item' | 'open-question' | 'marked-moment'

/** A tick of the ribbon: where it sits, what it says and where clicking it jumps. */
export interface RibbonTick {
  kind: TickKind
  /** The claim; for a marked moment, what the User wrote after the time (may be empty). */
  text: string
  /** When it was said: the first cited Segment's start, or the marked moment. */
  atMs: number
  target: JumpTarget
}

export interface MeetingRibbon {
  /** How long the timeline is: the Meeting's duration, or its transcript's end if later. */
  lengthMs: number
  turns: SpeakerTurn[]
  /** In time order; claims said at the same moment keep the Summary's order. */
  ticks: RibbonTick[]
}

/** A "★ Marked at 12:34" line of the User Notes (ticket 42), with what was written after it. */
const MARKED_LINE = /^\s*★ Marked at (\d+):(\d{2})(?::(\d{2}))?(.*)$/

/** The moments the User marked, in the order the notes list them. */
export function markedMoments(notes: string): { atMs: number; note: string }[] {
  return notes.split('\n').flatMap((line) => {
    const match = MARKED_LINE.exec(line)
    if (!match) return []
    const [, first, second, third, rest] = match
    const [hours, minutes, seconds] = third
      ? [Number(first), Number(second), Number(third)]
      : [0, Number(first), Number(second)]
    const note = rest.replace(/^\s*[—–-]?\s*/, '').trim()
    return [{ atMs: ((hours * 60 + minutes) * 60 + seconds) * 1000, note }]
  })
}

/**
 * The ribbon of a Meeting, from its Final Transcript, its Summary's evidence and the moments
 * marked in its User Notes. None without a Final Transcript (there is nothing to jump to), or
 * when it would be empty: no Speakers told apart and nothing to tick.
 */
export function meetingRibbon({
  transcript,
  summary,
  userNotes,
  durationMs
}: {
  transcript: readonly Segment[]
  summary: Summary | null
  userNotes: string
  durationMs: number | null
}): MeetingRibbon | null {
  if (transcript.length === 0) return null
  const turns = speakerTurns(transcript)

  const claim = (kind: TickKind, item: SummaryItem): RibbonTick[] => {
    const cited = citedSegments(transcript, item.evidenceSegmentIds)
    if (cited.length === 0) return []
    const atMs = Math.min(...cited.map((s) => s.startMs))
    return [{ kind, text: item.text, atMs, target: { segmentIds: cited.map((s) => s.id) } }]
  }
  const ticks = [
    ...(summary?.decisions ?? []).flatMap((item) => claim('decision', item)),
    ...(summary?.actionItems ?? []).flatMap((item) => claim('action-item', item)),
    ...(summary?.openQuestions ?? []).flatMap((item) => claim('open-question', item)),
    ...markedMoments(userNotes).map(({ atMs, note }): RibbonTick => ({
      kind: 'marked-moment',
      text: note,
      atMs,
      target: { atMs }
    }))
  ].sort((a, b) => a.atMs - b.atMs)

  if (turns.length === 0 && ticks.length === 0) return null
  const lengthMs = Math.max(durationMs ?? 0, ...transcript.map((s) => s.endMs))
  return { lengthMs, turns, ticks }
}

/** Where a moment sits on a ribbon `lengthMs` long, as a percentage of its width. */
export function tickPosition(atMs: number, lengthMs: number): number {
  if (lengthMs <= 0) return 0
  return Math.min(100, Math.max(0, (atMs / lengthMs) * 100))
}

export const tickKindLabel: Record<TickKind, string> = {
  decision: 'Decision',
  'action-item': 'Action Item',
  'open-question': 'Open Question',
  'marked-moment': 'Marked moment'
}

/** A tick's accessible name: "Decision: Launch on Friday, at 1:05". */
export function tickName({ kind, text, atMs }: RibbonTick): string {
  const what = text ? `${tickKindLabel[kind]}: ${text}` : tickKindLabel[kind]
  return `${what}, at ${formatTimestamp(atMs)}`
}
