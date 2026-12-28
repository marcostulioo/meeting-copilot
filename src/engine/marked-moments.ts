import { formatTimestamp } from './markdown-export'

/** A moment the User marked during a live Meeting, as a line added to its User Notes. */
export interface MarkedMoment {
  /** Where on the Meeting's timeline (the transcripts' clock), in ms from its start. */
  atMs: number
  /** The line added to the User Notes, e.g. "★ Marked at 12:34". */
  line: string
}

/** 754_000 → "★ Marked at 12:34": how a marked moment is written in the User Notes. */
export const markedMomentLine = (atMs: number): string => `★ Marked at ${formatTimestamp(atMs)}`

/** A marked moment line anywhere in the notes, also one the User edited after the time. */
const MARKED_LINE = /^★ Marked at \d+:\d{2}(:\d{2})?/m

/** Whether the User Notes hold at least one marked moment. */
export const hasMarkedMoments = (notes: string): boolean => MARKED_LINE.test(notes)

/** The notes with `line` on a line of its own at the end. */
export const withLineAdded = (notes: string, line: string): string =>
  notes === '' || notes.endsWith('\n') ? `${notes}${line}` : `${notes}\n${line}`
