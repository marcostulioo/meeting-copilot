// The MCP server an assistant (e.g. Claude Desktop) starts to read the User's Meetings: three
// read-only tools over the Meeting reader. Every answer is bounded in tokens, so one call never
// floods the assistant's context. Meeting text comes from the shared Context export formatter,
// the same Markdown the app exports and copies. Times and Meetings come with meetingcopilot://
// links, so an answer that keeps them opens the app at that moment.
import { McpServer } from '@modelcontextprotocol/server'
import * as z from 'zod/v4'
import { meetingLink } from '../engine/deep-link'
import {
  estimateTokens,
  formatTimestamp,
  renderContext,
  renderCopyableText,
  renderMeetingMarkdown
} from '../engine/markdown-export'
import type { MeetingReader } from '../engine/meeting-reader'
import type { ExcerptPart, FolderScope, Meeting, MeetingDetail, SearchHit } from '../engine/types'
import { version } from '../../package.json'
import { MCP_SERVER_NAME } from './config'

/**
 * Most tokens in one answer, as the shared formatter estimates them (it errs high). A Meeting
 * longer than that comes shortened by the formatter, its parts readable whole in pages.
 */
export const MAX_ANSWER_TOKENS = 12_000
/** Most Meetings search_meetings gives, and how many when the assistant does not say. */
const MAX_MEETINGS = 25
const DEFAULT_MEETINGS = 10
/** Most matches shown per Meeting found. */
const MATCHES_PER_MEETING = 3
/**
 * Most search hits read before grouping them by Meeting and keeping those in the date range:
 * enough that one long Meeting matching many times cannot hide the others.
 */
const MAX_SEARCH_HITS = 2_000
const MAX_ACTION_ITEMS = 200
const DEFAULT_ACTION_ITEMS = 50
/** Most Folder names an error lists when the Folder asked for does not exist. */
const MAX_FOLDERS_LISTED = 50

const INSTRUCTIONS = `Read-only access to the User's Meetings recorded or imported with Meeting Copilot, a local meeting assistant on this Mac: their Summaries (Decisions, Action Items, Open Questions), User Notes and Final Transcripts.
Start with search_meetings (by words, or the most recent with no words) or list_action_items, then read one Meeting with get_meeting. Both can keep the Meetings of one Folder (the User's groups, e.g. a client or a project) or those in no Folder. Dates are this Mac's local time. Nothing can be changed through this server.
Times come as Markdown links, e.g. [0:42](meetingcopilot://meeting/<id>?t=42), and Meetings with a link: clicking one opens Meeting Copilot on this Mac at that Meeting and moment. Keep these links next to what you cite, so the User can check it in the app.`

/** Whether `date` (YYYY-MM-DD) is a day of the calendar, e.g. not 2026-02-30. */
function isCalendarDay(date: string): boolean {
  const [year, month, day] = date.split('-').map(Number)
  const at = new Date(year, month - 1, day)
  return at.getFullYear() === year && at.getMonth() === month - 1 && at.getDate() === day
}

/** A local calendar date, e.g. 2026-12-20; both bounds of a range are included. */
const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'a date written YYYY-MM-DD')
  .refine(isCalendarDay, 'a day of the calendar')
  .describe('A date on this Mac, YYYY-MM-DD, included')

const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
}

/** Which Meetings a tool looks at: created between two local days, in one Folder or in none. */
interface MeetingScope {
  since?: string
  until?: string
  folder?: FolderScope
}

const startOfDay = (date: string, plusDays = 0): number => {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day + plusDays).getTime()
}

/** The arguments that pick a Folder, shared by the tools that list Meetings or their items. */
const folderArguments = {
  folder: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("A Folder's name (case ignored): keeps the Meetings in that Folder"),
  noFolder: z.boolean().optional().describe('true keeps the Meetings in no Folder')
}

interface ScopeArguments {
  since?: string
  until?: string
  folder?: string
  noFolder?: boolean
}

/**
 * The scope the arguments ask for. Refuses a range that ends before it starts, which would
 * quietly find nothing, and a Folder that does not exist, saying which ones do.
 */
function scopeOf(reader: MeetingReader, args: ScopeArguments): MeetingScope {
  const { since, until, folder, noFolder } = args
  if (since && until && startOfDay(since) > startOfDay(until)) {
    throw new Error(`since (${since}) is after until (${until})`)
  }
  if (folder !== undefined && noFolder) {
    throw new Error('Give either folder or noFolder, not both')
  }
  if (noFolder) return { since, until, folder: { folderId: null } }
  if (folder === undefined) return { since, until }
  // Folder names are unique ignoring case, so at most one matches.
  const wanted = folder.trim().toLocaleLowerCase()
  const folders = reader.listFolders()
  const found = folders.find((candidate) => candidate.name.toLocaleLowerCase() === wanted)
  if (found) return { since, until, folder: { folderId: found.id } }
  const names = folders.slice(0, MAX_FOLDERS_LISTED).map((candidate) => `"${candidate.name}"`)
  const more =
    folders.length > MAX_FOLDERS_LISTED ? ` and ${folders.length - MAX_FOLDERS_LISTED} more` : ''
  throw new Error(
    `No Folder named "${folder.trim()}". ` +
      (folders.length > 0
        ? `The Folders are: ${names.join(', ')}${more}.`
        : 'There are no Folders yet.')
  )
}

/** Whether a Meeting created at `createdAt` (ISO) falls on or between the scope's local days. */
function inScope(scope: MeetingScope, createdAt: string): boolean {
  const at = new Date(createdAt).getTime()
  if (scope.since && at < startOfDay(scope.since)) return false
  if (scope.until && at >= startOfDay(scope.until, 1)) return false
  return true
}

const pad = (n: number): string => String(n).padStart(2, '0')

/**
 * `iso` in this Mac's local time with its UTC offset, e.g. 2026-12-20T23:30:00-03:00: the same
 * day the date filters (and the User) see, still an exact instant.
 */
function localTime(iso: string): string {
  const at = new Date(iso)
  const offset = -at.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  )
}

/** Lowercase without accents, so "João" matches "joao". */
const folded = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const contains = (text: string | null, wanted: string | undefined): boolean =>
  wanted === undefined || (text !== null && folded(text).includes(folded(wanted)))

/** Matched words in bold, as Markdown. */
const excerptText = (parts: ExcerptPart[]): string =>
  parts.map((part) => (part.matched ? `**${part.text}**` : part.text)).join('')

const MATCH_PLACE = { title: 'title', 'user-notes': 'user notes', segment: 'transcript' } as const

interface MeetingListing {
  id: string
  title: string | null
  date: string
  durationMinutes: number | null
  stage: Meeting['stage']
  /** The Folder's name, only for a Meeting in one. */
  folder?: string
  /** Opens the Meeting in the app. */
  link: string
  /** `at` and `link` for a match in the transcript: when it was said, and the link there. */
  matches?: { in: string; at?: string; link?: string; excerpt: string }[]
}

/** What a list says about a Meeting: enough to pick one to read with get_meeting. */
const meetingListing = (meeting: Meeting): MeetingListing => ({
  id: meeting.id,
  title: meeting.title,
  date: localTime(meeting.createdAt),
  durationMinutes: meeting.durationMs === null ? null : Math.round(meeting.durationMs / 60_000),
  stage: meeting.stage,
  ...(meeting.folder ? { folder: meeting.folder.name } : {}),
  link: meetingLink(meeting.id)
})

const textAnswer = (text: string) => ({ content: [{ type: 'text' as const, text }] })

/**
 * JSON of `build(n, cut)` with as many of `count` entries as fit in MAX_ANSWER_TOKENS; `cut`
 * says whether some were left out to fit.
 */
function boundedJson(count: number, build: (kept: number, cut: boolean) => unknown): string {
  const json = (kept: number): string => JSON.stringify(build(kept, kept < count))
  const fits = (kept: number): boolean => estimateTokens(json(kept)) <= MAX_ANSWER_TOKENS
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
 * The page of `text` that starts at character `offset`: as much as fits in MAX_ANSWER_TOKENS,
 * cut after a line break when there is one in its second half, with a note saying where the
 * next page starts.
 */
function page(text: string, offset: number): string {
  if (offset > 0 && offset >= text.length) {
    throw new Error(`offset ${offset} is past the end of this text (${text.length} characters)`)
  }
  const rest = text.slice(offset)
  if (estimateTokens(rest) <= MAX_ANSWER_TOKENS) return rest
  // The longest start of `rest` that fits: a character costs at most a token.
  let low = MAX_ANSWER_TOKENS
  let high = rest.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (estimateTokens(rest.slice(0, middle)) <= MAX_ANSWER_TOKENS) low = middle
    else high = middle - 1
  }
  const lineBreak = rest.lastIndexOf('\n', low - 1)
  const length = lineBreak > low / 2 ? lineBreak + 1 : low
  const end = offset + length
  return (
    rest.slice(0, length) +
    `\n\n_[Page: characters ${offset}–${end} of ${text.length}. Call get_meeting again with the same part and offset=${end} to read on.]_`
  )
}

/** A note before a Meeting that is not ready: its Markdown may still miss parts. */
const notReadyNote = (meeting: MeetingDetail): string =>
  meeting.stage === 'ready'
    ? ''
    : `_This Meeting is still ${meeting.stage}: its Final Transcript or Summary may be missing or incomplete._\n\n`

/**
 * The whole Meeting, as exported. When it does not fit in one answer, the formatter shortens
 * it the way "Copy as context" does (Final Transcript first), and a note says how to read the
 * parts in full.
 */
function wholeMeeting(meeting: MeetingDetail): string {
  const markdown = renderMeetingMarkdown(meeting).markdown
  if (estimateTokens(notReadyNote(meeting) + markdown) <= MAX_ANSWER_TOKENS) {
    return notReadyNote(meeting) + markdown
  }
  const note =
    '\n\n_[Shortened to fit one answer. Read the Final Transcript in full, page by page, with get_meeting part="transcript"; the Summary alone with part="summary".]_'
  // Room for the notes, so the answer as a whole stays in the bound.
  const tokenBudget = MAX_ANSWER_TOKENS - estimateTokens(notReadyNote(meeting) + note)
  return notReadyNote(meeting) + renderContext([meeting], { tokenBudget }).markdown + note
}

/** Search hits grouped by Meeting, in the order of each Meeting's best hit. */
function groupHits(hits: SearchHit[]): Map<string, SearchHit[]> {
  const byMeeting = new Map<string, SearchHit[]>()
  for (const hit of hits) {
    byMeeting.set(hit.meetingId, [...(byMeeting.get(hit.meetingId) ?? []), hit])
  }
  return byMeeting
}

/** An MCP server with the Meeting tools, reading through `reader`. */
export function createMeetingsMcpServer(reader: MeetingReader): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, title: 'Meeting Copilot', version },
    { instructions: INSTRUCTIONS }
  )

  server.registerTool(
    'search_meetings',
    {
      title: 'Search Meetings',
      description:
        "Searches the User's Meetings by words in their title, User Notes or Final Transcript (accents and case are ignored, each word matches as a prefix, all words must match), best matches first, with short excerpts. With no query, lists the most recent Meetings. Optional dates keep the Meetings created between them; folder keeps those of one Folder, noFolder those in none. Returns each Meeting's id for get_meeting; dates are local time.",
      inputSchema: z.object({
        query: z
          .string()
          .max(200)
          .optional()
          .describe('Words to look for; omit to list recent Meetings'),
        since: localDate.optional(),
        until: localDate.optional(),
        ...folderArguments,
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
    async ({ query, since, until, folder, noFolder, limit = DEFAULT_MEETINGS }) => {
      const scope = scopeOf(reader, { since, until, folder, noFolder })
      const words = query?.trim()
      let found: MeetingListing[]
      // Hits were cut at MAX_SEARCH_HITS: Meetings past it may match too.
      let hitsCut = false
      if (words) {
        const meetings = new Map(reader.listMeetings(scope.folder).map((m) => [m.id, m]))
        // The Folder is filtered before the hits are cut, so other Meetings cannot crowd it out.
        const hits = reader.searchMeetings(words, scope.folder, MAX_SEARCH_HITS)
        hitsCut = hits.length === MAX_SEARCH_HITS
        found = [...groupHits(hits)].flatMap(([meetingId, meetingHits]) => {
          const meeting = meetings.get(meetingId)
          if (!meeting || !inScope(scope, meeting.createdAt)) return []
          const matches = meetingHits.slice(0, MATCHES_PER_MEETING).map((hit) => ({
            in: MATCH_PLACE[hit.match.source],
            ...(hit.match.source === 'segment'
              ? {
                  at: formatTimestamp(hit.match.startMs),
                  link: meetingLink(meetingId, hit.match.startMs)
                }
              : {}),
            excerpt: excerptText(hit.excerpt)
          }))
          return [{ ...meetingListing(meeting), matches }]
        })
      } else {
        found = reader
          .listMeetings(scope.folder)
          .filter((meeting) => inScope(scope, meeting.createdAt))
          .map(meetingListing)
      }
      const count = Math.min(found.length, limit)
      return textAnswer(
        boundedJson(count, (kept, cut) => ({
          meetings: found.slice(0, kept),
          more: cut || found.length > limit || hitsCut
        }))
      )
    }
  )

  server.registerTool(
    'get_meeting',
    {
      title: 'Get a Meeting',
      description: `Reads one Meeting as Markdown, as Meeting Copilot exports it: front matter (date, duration, Folder, Speakers), its Summary (Decisions, Action Items with owner and due date, Open Questions, each with the [m:ss] times it was said, as meetingcopilot:// links that open the app there), the User's own notes and the Final Transcript (timestamped turns by Speaker). Answers stay under about ${MAX_ANSWER_TOKENS} tokens: a longer Meeting comes shortened (Final Transcript first), and part "transcript" or "summary" reads that part in full, in pages that end with the offset of the next one.`,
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
          .describe('With part "summary" or "transcript": where the page starts (default 0)')
      }),
      annotations: readOnly
    },
    async ({ meetingId, part = 'all', offset = 0 }) => {
      const meeting = reader.getMeeting(meetingId)
      if (!meeting) {
        if (reader.meetingPresence(meetingId) === 'trashed') {
          throw new Error(
            `The Meeting "${meetingId}" is in the Trash: restore it in Meeting Copilot to read it.`
          )
        }
        throw new Error(`No Meeting with ID "${meetingId}": find one with search_meetings.`)
      }
      if (part === 'all') {
        if (offset > 0) throw new Error('offset pages part "transcript" or "summary"')
        return textAnswer(wholeMeeting(meeting))
      }
      return textAnswer(page(renderCopyableText(meeting, part, { links: true }), offset))
    }
  )

  server.registerTool(
    'list_action_items',
    {
      title: 'List Action Items',
      description:
        'Lists the Action Items of the User\'s Meeting Summaries, newest Meeting first, each with its owner, due date (as said in the Meeting, e.g. "friday" or "2026-12-31"), whether the User checked it off in Meeting Copilot (done) and Meeting. Filters keep the items whose owner or due date contains the given text (accents and case ignored), the open or the done ones (status), whose Meeting was created between the dates, and whose Meeting is in the given Folder (or, with noFolder, in none). The done state is only read here: the User checks items off in the app.',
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
        status: z
          .enum(['open', 'done'])
          .optional()
          .describe(
            '"open" keeps the items not checked off yet, "done" the checked ones (default both)'
          ),
        since: localDate.optional(),
        until: localDate.optional(),
        ...folderArguments,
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
    async ({
      owner,
      due,
      status,
      since,
      until,
      folder,
      noFolder,
      limit = DEFAULT_ACTION_ITEMS
    }) => {
      const scope = scopeOf(reader, { since, until, folder, noFolder })
      const items = reader
        .listActionItems(scope.folder)
        .filter(
          (entry) =>
            inScope(scope, entry.meetingCreatedAt) &&
            contains(entry.actionItem.owner, owner) &&
            contains(entry.actionItem.dueDate, due) &&
            (status === undefined || entry.actionItem.done === (status === 'done'))
        )
        .map((entry) => ({
          text: entry.actionItem.text,
          owner: entry.actionItem.owner,
          due: entry.actionItem.dueDate,
          done: entry.actionItem.done,
          meeting: {
            id: entry.meetingId,
            title: entry.meetingTitle,
            date: localTime(entry.meetingCreatedAt),
            ...(entry.meetingFolder ? { folder: entry.meetingFolder.name } : {}),
            link: meetingLink(entry.meetingId)
          },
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
