// Turns Meetings into Markdown meant to be read by an assistant (e.g. pasted into Claude as
// context) and by the User: the exported file, the auto-exported file, the clipboard and the
// MCP server all use it. Summary first, evidence as the transcript's own timestamps, a compact
// Final Transcript. Pure functions of the Meetings, with no I/O.
import type {
  ActionItem,
  ContextExport,
  CopyablePart,
  MeetingDetail,
  MeetingMarkdown,
  Segment,
  Summary,
  SummaryItem
} from './types'

/** A Meeting to render, with the name of its Folder when it is in one. */
export interface ContextMeeting extends MeetingDetail {
  folder?: string | null
}

/** Shown for a Meeting that has no generated or edited title yet. */
export const UNTITLED_MEETING = 'Untitled Meeting'

/**
 * Most UTF-8 bytes of the title kept in a file name: with the date, time and ".md" the name
 * stays under APFS's 255-byte limit (an accented letter takes 2 bytes, a CJK character 3).
 */
const MAX_FILE_TITLE_BYTES = 200

/** A turn of the transcript is cut into paragraphs of about this long, each with its timestamp. */
const MAX_TURN_MS = 60_000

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

/** The Meeting's local date and time on this Mac, e.g. "2026-12-20" and "15:30". */
function localDateTime(iso: string): { date: string; time: string } {
  const at = new Date(iso)
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`
  }
}

/** Collapses line breaks and runs of spaces, so a title or an item fits on one line. */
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

/**
 * A YAML double-quoted scalar. JSON's string syntax is a subset of YAML's, so any title (with
 * colons, quotes, "#"…) stays one valid value.
 */
const yamlString = (text: string): string => JSON.stringify(text)

/**
 * The Meeting's details as YAML lines, always in this order and only the ones that are known:
 * title, date (local, "2026-12-20T15:30"), duration (quoted, or YAML 1.1 would read "1:02:03"
 * as a number), Speakers, Folder, source, main language and ID.
 */
function metadataLines(meeting: ContextMeeting): string[] {
  const { date, time } = localDateTime(meeting.createdAt)
  const speakers = speakersOf(meeting.finalTranscript)
  return [
    `title: ${yamlString(titleOf(meeting))}`,
    `date: ${date}T${time}`,
    ...(meeting.durationMs === null
      ? []
      : [`duration: ${yamlString(formatTimestamp(meeting.durationMs))}`]),
    ...(speakers.length > 0 ? [`speakers: [${speakers.map(yamlString).join(', ')}]`] : []),
    ...(meeting.folder ? [`folder: ${yamlString(meeting.folder)}`] : []),
    `source: ${meeting.source}`,
    ...(meeting.mainLanguage ? [`language: ${meeting.mainLanguage}`] : []),
    `id: ${yamlString(meeting.id)}`
  ]
}

/** " [0:04] [0:14]": when each evidence Segment starts, in transcript order. */
function evidenceTimes(item: SummaryItem, startOf: Map<number, number>): string {
  const starts = [...new Set(item.evidenceSegmentIds.flatMap((id) => startOf.get(id) ?? []))].sort(
    (a, b) => a - b
  )
  return starts.map((start) => ` [${formatTimestamp(start)}]`).join('')
}

function actionItemDetails(item: ActionItem): string {
  const details = [
    ...(item.owner ? [`owner: ${oneLine(item.owner)}`] : []),
    ...(item.dueDate ? [`due: ${oneLine(item.dueDate)}`] : [])
  ]
  return details.length > 0 ? ` (${details.join('; ')})` : ''
}

function section(heading: string, lines: string[], empty: string): string[] {
  return [heading, '', ...(lines.length > 0 ? lines : [`_${empty}_`]), '']
}

/** The Summary's Decisions, Action Items and Open Questions, each with when it was said. */
function summaryLines(summary: Summary, transcript: Segment[], level: number): string[] {
  const heading = (text: string): string => `${'#'.repeat(level)} ${text}`
  const startOf = new Map(transcript.map((s) => [s.id, s.startMs]))
  const item = (i: SummaryItem): string => `${oneLine(i.text)}${evidenceTimes(i, startOf)}`
  return [
    ...section(
      heading('Decisions'),
      summary.decisions.map((d) => `- ${item(d)}`),
      'No Decisions were made.'
    ),
    ...section(
      heading('Action Items'),
      summary.actionItems.map(
        (a) => `- [ ] ${oneLine(a.text)}${actionItemDetails(a)}${evidenceTimes(a, startOf)}`
      ),
      'No Action Items were taken on.'
    ),
    ...section(
      heading('Open Questions'),
      summary.openQuestions.map((q) => `- ${item(q)}`),
      'No Open Questions were left.'
    )
  ]
}

/** A paragraph of the compact transcript: one Speaker, from `startMs`. */
interface Turn {
  startMs: number
  speaker: string | null
  text: string
}

/** The IDs of the Segments the Summary cites as evidence. */
function citedSegments(summary: Summary | null): Set<number> {
  if (!summary) return new Set()
  const items = [...summary.decisions, ...summary.actionItems, ...summary.openQuestions]
  return new Set(items.flatMap((i) => i.evidenceSegmentIds))
}

/**
 * Consecutive Segments of one Speaker merged into turns, cut into a new paragraph about every
 * minute. A Segment the Summary cites keeps its own timestamp inside the turn, so every
 * evidence timestamp in the Summary appears in the transcript.
 */
function turnsOf(transcript: Segment[], cited: Set<number>): Turn[] {
  const turns: Turn[] = []
  for (const segment of transcript) {
    const text = oneLine(segment.text)
    const last = turns.at(-1)
    if (last && last.speaker === segment.speaker && segment.startMs - last.startMs < MAX_TURN_MS) {
      const marker = cited.has(segment.id) ? `[${formatTimestamp(segment.startMs)}] ` : ''
      last.text += ` ${marker}${text}`
    } else {
      turns.push({ startMs: segment.startMs, speaker: segment.speaker, text })
    }
  }
  return turns
}

/** "[0:04] Speaker 1: text", or "[0:04] text" when the Speaker is not known. */
const turnLine = (turn: Turn): string =>
  `[${formatTimestamp(turn.startMs)}] ${turn.speaker ? `${turn.speaker}: ` : ''}${turn.text}`

const transcriptLines = (turns: Turn[]): string[] => turns.flatMap((t) => [turnLine(t), ''])

const ME_IS_THE_USER = '_"Me" is the User, who recorded the Meeting._'
const LEFT_OUT = '_Left out to fit the token budget._'

/** How much of a Meeting goes into a document: the rest is left out to fit a token budget. */
interface Detail {
  /** How many turns of the Final Transcript, from the start. */
  turns: number
  userNotes: boolean
  summary: boolean
}

/** A Meeting with what its Markdown is made of worked out once. */
interface Prepared {
  meeting: ContextMeeting
  turns: Turn[]
  notes: string
}

const prepare = (meeting: ContextMeeting): Prepared => ({
  meeting,
  turns: turnsOf(meeting.finalTranscript, citedSegments(meeting.summary)),
  notes: meeting.userNotes.trim()
})

const allOf = ({ turns }: Prepared): Detail => ({
  turns: turns.length,
  userNotes: true,
  summary: true
})

/** Whether `detail` leaves out anything the Meeting has. */
const isTrimmed = ({ meeting, turns, notes }: Prepared, detail: Detail): boolean =>
  detail.turns < turns.length ||
  (!detail.userNotes && notes !== '') ||
  (!detail.summary && meeting.summary !== null)

function transcriptSection(turns: Turn[], kept: number): string[] {
  if (turns.length === 0) return []
  if (kept === 0) return ['## Final Transcript', '', LEFT_OUT, '']
  const lines = ['## Final Transcript', '', ...transcriptLines(turns.slice(0, kept))]
  if (kept === turns.length) return lines
  const last = formatTimestamp(turns[kept - 1].startMs)
  return [...lines, `_Final Transcript cut here, after [${last}], to fit the token budget._`, '']
}

/**
 * A Meeting's Markdown, as much of it as `detail` keeps. On its own it opens with YAML front
 * matter; inside a document of several Meetings its details go in a YAML block under its title.
 */
function meetingLines(
  { meeting, turns, notes }: Prepared,
  detail: Detail,
  alone: boolean
): string[] {
  const details = metadataLines(meeting)
  return [
    ...(alone ? ['---', ...details, '---', ''] : []),
    `# ${titleOf(meeting)}`,
    '',
    ...(alone ? [] : ['```yaml', ...details, '```', '']),
    ...(alone && meeting.finalTranscript.some((s) => s.speaker === 'Me')
      ? [ME_IS_THE_USER, '']
      : []),
    ...(meeting.summary
      ? [
          '## Summary',
          '',
          ...(detail.summary
            ? summaryLines(meeting.summary, meeting.finalTranscript, 3)
            : [LEFT_OUT, ''])
        ]
      : []),
    ...(notes
      ? [
          '## User Notes',
          '',
          ...(detail.userNotes
            ? ['_Typed by the User; not said in the Meeting._', '', notes, '']
            : [LEFT_OUT, ''])
        ]
      : []),
    ...transcriptSection(turns, detail.turns)
  ]
}

/**
 * The whole Meeting as Markdown: front matter, title, Summary, User Notes (labeled as the
 * User's, not said in the Meeting) and Final Transcript. Sections with nothing to show are
 * left out. This is the exported and auto-exported file; nothing is trimmed.
 */
export function renderMeetingMarkdown(meeting: ContextMeeting): MeetingMarkdown {
  const prepared = prepare(meeting)
  return {
    fileName: exportFileName(meeting),
    markdown: meetingLines(prepared, allOf(prepared), true).join('\n')
  }
}

/** What "Copy as context" fits in a token budget by default: room for a 200k-token window. */
export const DEFAULT_CONTEXT_TOKEN_BUDGET = 150_000

/**
 * Cost of `text` in quarter tokens: an ASCII character is a quarter of a token (English runs
 * at about four characters a token), any other character a whole one (accented letters often
 * split a word; a CJK character is about a token). Rough on purpose: no tokenizer is shipped,
 * and it errs towards too many tokens, so the document stays under the budget.
 */
function quarterTokens(text: string): number {
  let quarters = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    // A surrogate pair (an emoji) counts once, on its high half.
    if (code >= 0xdc00 && code <= 0xdfff) continue
    quarters += code < 0x80 ? 1 : 4
  }
  return quarters
}

/** Rough number of tokens an assistant reads in `text` (see `quarterTokens`). */
export const estimateTokens = (text: string): number => Math.ceil(quarterTokens(text) / 4)

/** The opening of a document of several Meetings: what they are and how to read them. */
function prefaceLines(meetings: ContextMeeting[], trimmed: boolean, tokenBudget: number): string[] {
  const first = localDateTime(meetings[0].createdAt).date
  const last = localDateTime(meetings[meetings.length - 1].createdAt).date
  const me = meetings.some((m) => m.finalTranscript.some((s) => s.speaker === 'Me'))
  const intro = [
    `${meetings.length} Meetings, oldest first.`,
    "Each Summary's [m:ss] timestamps point into the Final Transcript below it.",
    ...(me ? ['"Me" is the User, who recorded the Meetings.'] : []),
    ...(trimmed
      ? [
          `Some Meetings were shortened to fit about ${tokenBudget.toLocaleString('en-US')} tokens; each says where.`
        ]
      : [])
  ]
  return [
    '---',
    `meetings: ${meetings.length}`,
    `from: ${first}`,
    `to: ${last}`,
    '---',
    '',
    '# Meeting context',
    '',
    intro.join(' '),
    ''
  ]
}

/**
 * Meetings as one Markdown document to paste into an assistant as context, oldest first, made
 * to fit about `tokenBudget` tokens. One Meeting is its exported Markdown. When it does not
 * fit, it leaves out, in this order and each time from the oldest Meeting on: Final Transcripts
 * (the last one it reaches is cut where the budget ends instead), then User Notes, then
 * Summaries. Each Meeting keeps its title and details, so the document can still go over the
 * budget with very many Meetings. Throws for no Meetings.
 */
export function renderContext(
  meetings: ContextMeeting[],
  { tokenBudget }: { tokenBudget: number }
): ContextExport {
  if (meetings.length === 0) throw new Error('Pick at least one Meeting to copy')
  const ordered = [...meetings].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const prepared = ordered.map(prepare)
  const alone = prepared.length === 1
  const details = prepared.map(allOf)
  // Each Meeting's Markdown and its cost, worked out again only when its detail changes.
  const blocks = prepared.map((p, i) => meetingLines(p, details[i], alone).join('\n'))
  const costs = blocks.map(quarterTokens)
  const trimmed = (): boolean => prepared.some((p, i) => isTrimmed(p, details[i]))
  const preface = (): string =>
    alone ? '' : prefaceLines(ordered, trimmed(), tokenBudget).join('\n')
  const parts = (): string[] => (alone ? blocks : [preface(), ...blocks])
  const fits = (): boolean => {
    // The parts are joined by newlines, a quarter token each.
    const opening = alone ? 0 : quarterTokens(preface()) + 1
    const quarters = costs.reduce((sum, cost) => sum + cost, opening + costs.length - 1)
    return Math.ceil(quarters / 4) <= tokenBudget
  }
  const fitsWith = (i: number, detail: Detail): boolean => {
    details[i] = detail
    blocks[i] = meetingLines(prepared[i], detail, alone).join('\n')
    costs[i] = quarterTokens(blocks[i])
    return fits()
  }

  if (!fits()) {
    for (let i = 0; i < prepared.length && !fits(); i++) {
      const whole = details[i].turns
      if (whole === 0 || !fitsWith(i, { ...details[i], turns: 0 })) continue
      // Without its transcript it fits: keep as many of its first turns as still fit.
      let [low, high] = [0, whole]
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2)
        if (fitsWith(i, { ...details[i], turns: middle })) low = middle
        else high = middle
      }
      fitsWith(i, { ...details[i], turns: low })
    }
    for (let i = 0; i < prepared.length && !fits(); i++) {
      fitsWith(i, { ...details[i], userNotes: false })
    }
    for (let i = 0; i < prepared.length && !fits(); i++) {
      fitsWith(i, { ...details[i], summary: false })
    }
  }

  const markdown = parts().join('\n')
  return {
    markdown,
    meetingCount: prepared.length,
    tokenEstimate: estimateTokens(markdown),
    tokenBudget,
    trimmedMeetings: prepared.filter((p, i) => isTrimmed(p, details[i])).length
  }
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
  return transcriptLines(turnsOf(meeting.finalTranscript, citedSegments(meeting.summary))).join(
    '\n'
  )
}
