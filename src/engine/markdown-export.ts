// Turns a Meeting into Markdown: the exported file (e.g. for an Obsidian vault) and the text
// the User copies to the clipboard. Pure functions of the Meeting, with no I/O.
import type {
  ActionItem,
  CopyablePart,
  MeetingDetail,
  MeetingMarkdown,
  Segment,
  Summary,
  SummaryItem
} from './types'

/**
 * What the export reads from a Meeting. User Notes are optional so the export already renders
 * them once Meetings carry them; nothing is written for a Meeting without notes.
 */
export type ExportableMeeting = MeetingDetail & { userNotes?: string | null }

/** Shown for a Meeting that has no generated or edited title yet. */
export const UNTITLED_MEETING = 'Untitled Meeting'

/**
 * Most UTF-8 bytes of the title kept in a file name: with the date, time and ".md" the name
 * stays under APFS's 255-byte limit (an accented letter takes 2 bytes, a CJK character 3).
 */
const MAX_FILE_TITLE_BYTES = 200

/** The longest start of `text` that fits in `maxBytes` of UTF-8, never splitting a character. */
function truncateUtf8(text: string, maxBytes: number): string {
  let kept = ''
  let bytes = 0
  // for…of walks code points, so an emoji (two UTF-16 units) is kept or dropped whole.
  for (const char of text) {
    bytes += Buffer.byteLength(char, 'utf8')
    if (bytes > maxBytes) break
    kept += char
  }
  return kept
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** 83_000 → "1:23", 3_723_000 → "1:02:03". */
export function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = pad(totalSeconds % 60)
  return hours > 0 ? `${hours}:${pad(minutes)}:${seconds}` : `${minutes}:${seconds}`
}

/** The Meeting's local date and time on this Mac, e.g. "2026-12-20 15:30". */
function localDateTime(iso: string): { date: string; time: string } {
  const at = new Date(iso)
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`
  }
}

/** Collapses line breaks and runs of spaces, so a title fits on one line. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const titleOf = (meeting: MeetingDetail): string =>
  (meeting.title && oneLine(meeting.title)) || UNTITLED_MEETING

/**
 * "<date> <hhmm> <title>.md", e.g. "2026-12-20 1530 Weekly sync.md". The time keeps two
 * Meetings with the same title on the same day apart. Characters macOS or Finder treat
 * specially ("/", ":"), control characters and leading dots are replaced or dropped.
 */
export function exportFileName(meeting: MeetingDetail): string {
  const { date, time } = localDateTime(meeting.createdAt)
  const safeTitle = titleOf(meeting)
    // eslint-disable-next-line no-control-regex
    .replace(/[/:\\\u0000-\u001f\u007f]/g, '-')
    .replace(/^[.\s]+/, '')
  const fileTitle = truncateUtf8(safeTitle, MAX_FILE_TITLE_BYTES).trim()
  return `${date} ${time.replace(':', '')} ${fileTitle || UNTITLED_MEETING}.md`
}

/** The Speakers in the order they first spoke; empty when they are not known. */
function speakersOf(transcript: Segment[]): string[] {
  return [...new Set(transcript.flatMap((s) => (s.speaker ? [s.speaker] : [])))]
}

/** " (0:04, 0:14)": when each evidence Segment starts, in the order the Summary cites them. */
function evidenceTimes(item: SummaryItem, transcript: Segment[]): string {
  const startOf = new Map(transcript.map((s) => [s.id, s.startMs]))
  const times = item.evidenceSegmentIds.flatMap((id) => {
    const start = startOf.get(id)
    return start === undefined ? [] : [formatTimestamp(start)]
  })
  return times.length > 0 ? ` (${times.join(', ')})` : ''
}

function actionItemDetails(item: ActionItem): string {
  const details = [
    ...(item.owner ? [`owner: ${item.owner}`] : []),
    ...(item.dueDate ? [`due: ${item.dueDate}`] : [])
  ]
  return details.length > 0 ? ` (${details.join(', ')})` : ''
}

function section(heading: string, lines: string[], empty: string): string[] {
  return [heading, '', ...(lines.length > 0 ? lines : [`_${empty}_`]), '']
}

/** The Summary's Decisions, Action Items and Open Questions, each with when it was said. */
function summaryLines(summary: Summary, transcript: Segment[], level: number): string[] {
  const heading = (text: string): string => `${'#'.repeat(level)} ${text}`
  return [
    ...section(
      heading('Decisions'),
      summary.decisions.map((d) => `- ${oneLine(d.text)}${evidenceTimes(d, transcript)}`),
      'No Decisions were made.'
    ),
    ...section(
      heading('Action Items'),
      summary.actionItems.map(
        (a) => `- [ ] ${oneLine(a.text)}${actionItemDetails(a)}${evidenceTimes(a, transcript)}`
      ),
      'No Action Items were taken on.'
    ),
    ...section(
      heading('Open Questions'),
      summary.openQuestions.map((q) => `- ${oneLine(q.text)}${evidenceTimes(q, transcript)}`),
      'No Open Questions were left.'
    )
  ]
}

/** One paragraph per Segment: "**[0:04] Speaker 1:** text", or "**[0:04]** text" with no Speaker. */
function transcriptLines(transcript: Segment[]): string[] {
  return transcript.flatMap((s) => {
    const label = s.speaker
      ? `**[${formatTimestamp(s.startMs)}] ${s.speaker}:**`
      : `**[${formatTimestamp(s.startMs)}]**`
    return [`${label} ${oneLine(s.text)}`, '']
  })
}

/**
 * The whole Meeting as Markdown: title, date, duration and Speakers, then the Summary,
 * User Notes and Final Transcript. Sections with nothing to show are left out.
 */
export function renderMeetingMarkdown(meeting: ExportableMeeting): MeetingMarkdown {
  const { date, time } = localDateTime(meeting.createdAt)
  const speakers = speakersOf(meeting.finalTranscript)
  const notes = meeting.userNotes?.trim()
  const lines = [
    `# ${titleOf(meeting)}`,
    '',
    `- **Date:** ${date} ${time}`,
    ...(meeting.durationMs === null ? [] : [`- **Duration:** ${formatTimestamp(meeting.durationMs)}`]),
    ...(speakers.length > 0 ? [`- **Speakers:** ${speakers.join(', ')}`] : []),
    '',
    ...(meeting.summary
      ? ['## Summary', '', ...summaryLines(meeting.summary, meeting.finalTranscript, 3)]
      : []),
    ...(notes ? ['## User Notes', '', notes, ''] : []),
    ...(meeting.finalTranscript.length > 0
      ? ['## Final Transcript', '', ...transcriptLines(meeting.finalTranscript)]
      : [])
  ]
  return { fileName: exportFileName(meeting), markdown: lines.join('\n') }
}

/**
 * The Summary or the Final Transcript alone, as Markdown, to paste into a chat or an email.
 * Throws when the Meeting has none.
 */
export function renderCopyableText(meeting: MeetingDetail, part: CopyablePart): string {
  if (part === 'summary') {
    if (!meeting.summary) throw new Error('This Meeting has no Summary to copy')
    return summaryLines(meeting.summary, meeting.finalTranscript, 2).join('\n')
  }
  if (meeting.finalTranscript.length === 0) {
    throw new Error('This Meeting has no Final Transcript to copy')
  }
  return transcriptLines(meeting.finalTranscript).join('\n')
}
