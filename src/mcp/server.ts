// The MCP server an assistant (e.g. Claude Desktop) starts to read the User's Meetings: three
// read-only tools over the Meeting reader. Every answer is bounded in size, so one call never
// floods the assistant's context. Meeting text comes from the shared export formatter, the
// same Markdown the app exports and copies.
import { McpServer } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'
import {
  formatTimestamp,
  renderCopyableText,
  renderMeetingMarkdown
} from '../engine/markdown-export'
import type { MeetingReader } from '../engine/meeting-reader'
import type { ExcerptPart, Meeting, MeetingDetail, SearchHit } from '../engine/types'
import { version } from '../../package.json'

/** Most characters of text in one answer (about 12k tokens); longer Meetings come in pages. */
export const MAX_TEXT_CHARS = 50_000
/** Most Meetings search_meetings gives, and how many when the assistant does not say. */
const MAX_MEETINGS = 25
const DEFAULT_MEETINGS = 10
/** Most matches shown per Meeting found. */
const MATCHES_PER_MEETING = 3
const MAX_ACTION_ITEMS = 200
const DEFAULT_ACTION_ITEMS = 50

const INSTRUCTIONS = `Read-only access to the User's Meetings recorded or imported with Meeting Copilot, a local meeting assistant on this Mac: their Summaries (Decisions, Action Items, Open Questions), User Notes and Final Transcripts.
Start with search_meetings (by words, or the most recent with no words) or list_action_items, then read one Meeting with get_meeting. Nothing can be changed through this server.`

/** A local calendar date, e.g. 2026-12-20; both bounds of a range are included. */
const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'a date written YYYY-MM-DD')
  .describe('A date on this Mac, YYYY-MM-DD, included')

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
}

/** Which Meetings a tool looks at. Ticket 27 (Folders) adds the Folder here. */
interface MeetingScope {
  since?: string
  until?: string
}

/** Whether a Meeting created at `createdAt` (ISO) falls on or between the scope's dates. */
function inScope(scope: MeetingScope, createdAt: string): boolean {
  const at = new Date(createdAt).getTime()
  const day = (date: string, plusDays = 0): number => {
    const [year, month, dayOfMonth] = date.split('-').map(Number)
    return new Date(year, month - 1, dayOfMonth + plusDays).getTime()
  }
  if (scope.since && at < day(scope.since)) return false
  if (scope.until && at >= day(scope.until, 1)) return false
  return true
}

/** Lowercase without accents, so "João" matches "joao". */
const folded = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const contains = (text: string | null, wanted: string | undefined): boolean =>
  wanted === undefined || (text !== null && folded(text).includes(folded(wanted)))

/** Matched words in bold, as Markdown. */
const excerptText = (parts: ExcerptPart[]): string =>
  parts.map((part) => (part.matched ? `**${part.text}**` : part.text)).join('')

const MATCH_PLACE = { title: 'title', 'user-notes': 'user notes', segment: 'transcript' } as const

const meetingSummary = (meeting: Meeting) => ({
  id: meeting.id,
  title: meeting.title,
  date: meeting.createdAt,
  durationMinutes: meeting.durationMs === null ? null : Math.round(meeting.durationMs / 60_000),
  stage: meeting.stage
})

const textAnswer = (text: string) => ({ content: [{ type: 'text' as const, text }] })

/**
 * JSON of `build(n)` with as many of `count` entries as fit in MAX_TEXT_CHARS; `build` gets how
 * many entries to keep and whether some were left out.
 */
function boundedJson(count: number, build: (kept: number, more: boolean) => unknown): string {
  const json = (kept: number): string => JSON.stringify(build(kept, kept < count))
  const fits = (kept: number): boolean => json(kept).length <= MAX_TEXT_CHARS
  if (fits(count)) return json(count)
  // The most entries that fit: fewer entries never make the JSON longer.
  let low = 0
  let high = count - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(middle)) low = middle
    else high = middle - 1
  }
  return json(low)
}

/**
 * One page of `text`: MAX_TEXT_CHARS from `offset`, cut at a paragraph or line break when
 * there is one in the page's second half, with a note saying where the next page starts.
 */
function page(text: string, offset: number): string {
  if (offset > 0 && offset >= text.length) {
    throw new Error(
      `offset ${offset} is past the end of this Meeting's text (${text.length} characters)`
    )
  }
  if (text.length - offset <= MAX_TEXT_CHARS) return text.slice(offset)
  const window = text.slice(offset, offset + MAX_TEXT_CHARS)
  const half = MAX_TEXT_CHARS / 2
  const breakAt = [window.lastIndexOf('\n\n'), window.lastIndexOf('\n')].find((at) => at > half)
  const end = offset + (breakAt === undefined ? MAX_TEXT_CHARS : breakAt + 1)
  return (
    text.slice(offset, end) +
    `\n\n_[Truncated: characters ${offset}–${end} of ${text.length}. Call get_meeting again with offset=${end} to read on.]_`
  )
}

function meetingText(meeting: MeetingDetail, part: 'all' | 'summary' | 'transcript'): string {
  if (part === 'all') {
    const markdown = renderMeetingMarkdown(meeting).markdown
    return meeting.stage === 'ready'
      ? markdown
      : `_This Meeting is still ${meeting.stage}: its Final Transcript or Summary may be missing or incomplete._\n\n${markdown}`
  }
  return renderCopyableText(meeting, part)
}

/** Search hits grouped by Meeting, in the order of each Meeting's best hit. */
function groupHits(hits: SearchHit[]): Map<string, SearchHit[]> {
  const byMeeting = new Map<string, SearchHit[]>()
  for (const hit of hits)
    byMeeting.set(hit.meetingId, [...(byMeeting.get(hit.meetingId) ?? []), hit])
  return byMeeting
}

/** An MCP server with the Meeting tools, reading through `reader`. */
export function createMeetingsMcpServer(reader: MeetingReader): McpServer {
  const server = new McpServer(
    { name: 'meeting-copilot', title: 'Meeting Copilot', version },
    { instructions: INSTRUCTIONS }
  )

  server.registerTool(
    'search_meetings',
    {
      title: 'Search Meetings',
      description:
        "Searches the User's Meetings by words in their title, User Notes or Final Transcript (accents and case are ignored, each word matches as a prefix, all words must match), best matches first, with short excerpts. With no query, lists the most recent Meetings. Optional dates keep the Meetings created between them. Returns each Meeting's id for get_meeting.",
      inputSchema: z.object({
        query: z
          .string()
          .max(200)
          .optional()
          .describe('Words to look for; omit to list recent Meetings'),
        since: localDate.optional(),
        until: localDate.optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_MEETINGS)
          .optional()
          .describe(`Most Meetings to return (default ${DEFAULT_MEETINGS})`)
      }),
      annotations: readOnly
    },
    async ({ query, since, until, limit = DEFAULT_MEETINGS }) => {
      const scope: MeetingScope = { since, until }
      const words = query?.trim()
      let found: object[]
      if (words) {
        const meetings = new Map(reader.listMeetings().map((m) => [m.id, m]))
        found = [...groupHits(reader.searchMeetings(words))].flatMap(([meetingId, hits]) => {
          const meeting = meetings.get(meetingId)
          if (!meeting || !inScope(scope, meeting.createdAt)) return []
          const matches = hits.slice(0, MATCHES_PER_MEETING).map((hit) => ({
            in: MATCH_PLACE[hit.match.source],
            ...(hit.match.source === 'segment' ? { at: formatTimestamp(hit.match.startMs) } : {}),
            excerpt: excerptText(hit.excerpt)
          }))
          return [{ ...meetingSummary(meeting), matches }]
        })
      } else {
        found = reader
          .listMeetings()
          .filter((meeting) => inScope(scope, meeting.createdAt))
          .map(meetingSummary)
      }
      const count = Math.min(found.length, limit)
      return textAnswer(
        boundedJson(count, (kept, cut) => ({
          meetings: found.slice(0, kept),
          more: cut || found.length > limit
        }))
      )
    }
  )

  server.registerTool(
    'get_meeting',
    {
      title: 'Get a Meeting',
      description: `Reads one Meeting as Markdown: title, date, duration and Speakers, then its Summary (Decisions, Action Items with owner and due date, Open Questions, each with when it was said), User Notes and Final Transcript (timestamped, by Speaker). part "summary" or "transcript" gives that part alone. Answers longer than ${MAX_TEXT_CHARS} characters come in pages: the answer ends with the offset to read the next one.`,
      inputSchema: z.object({
        meetingId: z
          .string()
          .min(1)
          .max(100)
          .describe('The id search_meetings or list_action_items gave'),
        part: z
          .enum(['all', 'summary', 'transcript'])
          .optional()
          .describe('What to read (default "all")'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start reading, from the previous page (default 0)')
      }),
      annotations: readOnly
    },
    async ({ meetingId, part = 'all', offset = 0 }) => {
      const meeting = reader.getMeeting(meetingId)
      if (!meeting) {
        throw new Error(`No Meeting with ID "${meetingId}": find one with search_meetings.`)
      }
      return textAnswer(page(meetingText(meeting, part), offset))
    }
  )

  server.registerTool(
    'list_action_items',
    {
      title: 'List Action Items',
      description:
        'Lists the Action Items of the User\'s Meeting Summaries, newest Meeting first, each with its owner, due date (as said in the Meeting, e.g. "friday" or "2026-12-31") and Meeting. Filters keep the items whose owner or due date contains the given text (accents and case ignored) and whose Meeting was created between the dates.',
      inputSchema: z.object({
        owner: z
          .string()
          .max(100)
          .optional()
          .describe('Text the owner contains, e.g. a first name'),
        due: z
          .string()
          .max(100)
          .optional()
          .describe('Text the due date contains, e.g. "friday" or "2026-12"'),
        since: localDate.optional(),
        until: localDate.optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_ACTION_ITEMS)
          .optional()
          .describe(`Most Action Items to return (default ${DEFAULT_ACTION_ITEMS})`)
      }),
      annotations: readOnly
    },
    async ({ owner, due, since, until, limit = DEFAULT_ACTION_ITEMS }) => {
      const scope: MeetingScope = { since, until }
      const items = reader
        .listActionItems()
        .filter(
          (entry) =>
            inScope(scope, entry.meetingCreatedAt) &&
            contains(entry.actionItem.owner, owner) &&
            contains(entry.actionItem.dueDate, due)
        )
        .map((entry) => ({
          text: entry.actionItem.text,
          owner: entry.actionItem.owner,
          due: entry.actionItem.dueDate,
          meeting: { id: entry.meetingId, title: entry.meetingTitle, date: entry.meetingCreatedAt },
          // Only when it matters: the Summary predates the Meeting's current Final Transcript.
          ...(entry.summaryStale ? { summaryStale: true } : {})
        }))
      const count = Math.min(items.length, limit)
      return textAnswer(
        boundedJson(count, (kept, cut) => ({
          actionItems: items.slice(0, kept),
          total: items.length,
          more: cut || items.length > limit
        }))
      )
    }
  )

  return server
}
