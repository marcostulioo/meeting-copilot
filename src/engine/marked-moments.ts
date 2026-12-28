import { formatTimestamp } from './markdown-export'

/** 754_000 → "★ Marked at 12:34": how a marked moment is written in the User Notes. */
export const markedMomentLine = (atMs: number): string => `★ Marked at ${formatTimestamp(atMs)}`

/**
 * A "★ Marked at 12:34" line of the User Notes: the time (minutes:seconds or
 * hours:minutes:seconds), then whatever the User wrote after it. The one pattern the Summary
 * prompt and the Meeting ribbon read marks with.
 */
const MARKED_LINE = /^\s*★ Marked at (\d+):(\d{2})(?::(\d{2}))?(.*)$/

/** A moment the User marked: where the Meeting was, and what they wrote after the time. */
export interface MarkedMoment {
  atMs: number
  note: string
}

/** The moments marked in the User Notes, in the order the notes list them. */
export function markedMoments(notes: string): MarkedMoment[] {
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

/** Whether the User Notes hold at least one marked moment, also one edited after the time. */
export const hasMarkedMoments = (notes: string): boolean => markedMoments(notes).length > 0

/** The notes with `line` on a line of its own at the end. */
export const withLineAdded = (notes: string, line: string): string =>
  notes === '' || notes.endsWith('\n') ? `${notes}${line}` : `${notes}\n${line}`
