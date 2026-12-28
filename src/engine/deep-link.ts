// meetingcopilot:// deep links: `meetingcopilot://meeting/<id>?t=<seconds>` opens the history
// window at a Meeting, on its Transcript at that moment. The exports and the MCP server write
// them next to timestamps; the main process reads them when macOS (or a second copy of the app)
// hands one over. Building and reading live here together so they can never disagree. A link
// can only ever name a Meeting and a moment: anything else is refused, never acted on.

/** The URL scheme, without "://" (also declared in electron-builder.yml's `protocols`). */
export const DEEP_LINK_PROTOCOL = 'meetingcopilot'

/** What a deep link opens: a Meeting, at a moment of its Final Transcript when given. */
export interface MeetingLink {
  meetingId: string
  /** Where in the Meeting, in milliseconds (whole seconds, as the link carries it). */
  atMs?: number
}

/** Meeting IDs are UUIDs; tests use short ones. Nothing that could change a link's meaning. */
const MEETING_ID = /^[A-Za-z0-9_-]{1,100}$/
/** Whole seconds, up to about 115 days: more than any Meeting. */
const SECONDS = /^\d{1,7}$/
/** Longer than any link this app writes; a longer one is not ours. */
const MAX_LINK_LENGTH = 2_048

/**
 * The link to a Meeting, at `atMs` (rounded down to the second) when given, e.g.
 * `meetingcopilot://meeting/0b6f…?t=42`. Throws for an ID or a moment a link could not carry.
 */
export function meetingLink(meetingId: string, atMs?: number): string {
  if (!MEETING_ID.test(meetingId))
    throw new Error(`Not a Meeting ID a link can carry: ${meetingId}`)
  const base = `${DEEP_LINK_PROTOCOL}://meeting/${meetingId}`
  if (atMs === undefined) return base
  if (!Number.isFinite(atMs) || atMs < 0) throw new Error(`Not a moment of a Meeting: ${atMs}`)
  return `${base}?t=${Math.floor(atMs / 1000)}`
}

/**
 * The Meeting and moment a deep link names, or undefined for anything else: another scheme or
 * kind of link, extra path parts, credentials or a port, an ID with other characters, a time
 * that is not whole seconds (or given twice). Other query parameters and the fragment are
 * ignored, so a link someone tags (`&from=…`) still opens.
 */
export function parseMeetingLink(link: string): MeetingLink | undefined {
  if (link.length > MAX_LINK_LENGTH) return undefined
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return undefined
  }
  if (url.protocol !== `${DEEP_LINK_PROTOCOL}:` || url.hostname !== 'meeting') return undefined
  if (url.username || url.password || url.port) return undefined
  const path = /^\/([^/]+)\/?$/.exec(url.pathname)
  if (!path) return undefined
  let meetingId: string
  try {
    meetingId = decodeURIComponent(path[1])
  } catch {
    return undefined
  }
  if (!MEETING_ID.test(meetingId)) return undefined
  const times = url.searchParams.getAll('t')
  if (times.length === 0) return { meetingId }
  if (times.length > 1 || !SECONDS.test(times[0])) return undefined
  return { meetingId, atMs: Number(times[0]) * 1000 }
}

/**
 * The deep link among a process's arguments, if any: in development, and on Windows or Linux,
 * the link arrives as an argument (`electron . meetingcopilot://…`) rather than through macOS's
 * open-url event, both at launch and in the second copy the single-instance lock turns away.
 */
export function deepLinkInArgv(argv: readonly string[]): string | undefined {
  const prefix = `${DEEP_LINK_PROTOCOL}://`
  return argv.find((arg) => arg.toLowerCase().startsWith(prefix))
}

/** Whether the Meeting a link names is in the app, in the Trash or not there at all. */
export type LinkedMeetingPresence = 'present' | 'trashed' | 'unknown'

/** Why a deep link opened no Meeting: the history window says so instead. */
export type DeepLinkRefusal = 'not-a-meeting-link' | 'unknown-meeting' | 'trashed-meeting'

/** Where a deep link takes the history window: a Meeting, or a message saying why not. */
export type DeepLinkTarget =
  | { type: 'meeting'; meetingId: string; atMs?: number }
  | { type: 'link-refused'; reason: DeepLinkRefusal }

/**
 * What opening `link` does: show its Meeting (at its moment), or say why it can't (a link that
 * isn't one to a Meeting, a Meeting not in the app, one in the Trash). `presenceOf` looks the
 * Meeting up; it is only asked about a well-formed ID.
 */
export function deepLinkTarget(
  link: string,
  presenceOf: (meetingId: string) => LinkedMeetingPresence
): DeepLinkTarget {
  const parsed = parseMeetingLink(link)
  if (!parsed) return { type: 'link-refused', reason: 'not-a-meeting-link' }
  const presence = presenceOf(parsed.meetingId)
  if (presence === 'unknown') return { type: 'link-refused', reason: 'unknown-meeting' }
  if (presence === 'trashed') return { type: 'link-refused', reason: 'trashed-meeting' }
  return { type: 'meeting', ...parsed }
}
