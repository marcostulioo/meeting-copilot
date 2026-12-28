import type { Folder, MeetingListItem, SearchHit, SearchMatch } from '../../engine/types'

/** A command the command bar can run, with its app menu shortcut when it has one. */
export interface BarCommand {
  id: string
  label: string
  /** The shortcut as the app menu shows it, e.g. "⇧⌘N". */
  shortcut?: string
  /** The same shortcut for `aria-keyshortcuts`, e.g. "Shift+Meta+N". */
  keys?: string
  run(): void
}

/** One row of the command bar: a Meeting to open, a Folder to show or a command to run. */
export type BarItem =
  | {
      kind: 'meeting'
      key: string
      meetingId: string
      title: string | null
      createdAt: string
      /** Where the search matched, to open the Meeting there; null for a recent Meeting. */
      match: SearchMatch | null
      byMeaning: boolean
    }
  | { kind: 'folder'; key: string; folder: Folder }
  | { kind: 'command'; key: string; command: BarCommand }

export interface BarSection {
  label: 'Meetings' | 'Folders' | 'Commands'
  items: BarItem[]
}

/** How many Meetings the command bar lists: the latest ones, or the best search hits. */
export const BAR_MEETINGS = 6

/** Lower case, accents and extra spaces aside, so "reuniao" finds "Reunião". */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Whether every word typed appears in `text`, in any order (an empty query matches all). */
export function matchesQuery(text: string, query: string): boolean {
  const haystack = normalize(text)
  return normalize(query)
    .split(' ')
    .every((word) => haystack.includes(word))
}

/**
 * One hit per Meeting, in the search's order (its best match first), up to `limit`: the search
 * answers a hit per matching Segment, while the command bar opens Meetings.
 */
export function bestHitPerMeeting(hits: readonly SearchHit[], limit = BAR_MEETINGS): SearchHit[] {
  const seen = new Set<string>()
  const best: SearchHit[] = []
  for (const hit of hits) {
    if (seen.has(hit.meetingId)) continue
    seen.add(hit.meetingId)
    best.push(hit)
    if (best.length === limit) break
  }
  return best
}

/**
 * What the command bar lists for `query`: Meetings (the latest ones when nothing is typed, else
 * the search hits, one per Meeting), the Folders and the commands whose names match. Sections
 * with nothing in them are left out.
 */
export function barSections({
  query,
  hits,
  meetings,
  folders,
  commands
}: {
  query: string
  /** The search's answer for `query`, or null when nothing is typed (or no answer yet). */
  hits: readonly SearchHit[] | null
  meetings: readonly MeetingListItem[]
  folders: readonly Folder[]
  commands: readonly BarCommand[]
}): BarSection[] {
  const typed = query.trim() !== ''
  const meetingItems: BarItem[] = typed
    ? bestHitPerMeeting(hits ?? []).map((hit) => ({
        kind: 'meeting',
        key: `meeting:${hit.meetingId}`,
        meetingId: hit.meetingId,
        title: hit.meetingTitle,
        createdAt: hit.meetingCreatedAt,
        match: hit.match,
        byMeaning: hit.byMeaning === true
      }))
    : meetings.slice(0, BAR_MEETINGS).map((meeting) => ({
        kind: 'meeting',
        key: `meeting:${meeting.id}`,
        meetingId: meeting.id,
        title: meeting.title,
        createdAt: meeting.createdAt,
        match: null,
        byMeaning: false
      }))
  const sections: BarSection[] = [
    { label: 'Meetings', items: meetingItems },
    {
      label: 'Folders',
      items: folders
        .filter((folder) => matchesQuery(folder.name, query))
        .map((folder) => ({ kind: 'folder', key: `folder:${folder.id}`, folder }))
    },
    {
      label: 'Commands',
      items: commands
        .filter((command) => matchesQuery(command.label, query))
        .map((command) => ({ kind: 'command', key: `command:${command.id}`, command }))
    }
  ]
  return sections.filter((section) => section.items.length > 0)
}

/**
 * The row a key moves the active row to, among `count` rows: Up and Down step and wrap, Cmd+Up
 * and Cmd+Down go to the ends (plain Home and End still move the caret in the field); null for a
 * key that doesn't move.
 */
export function activeAfterKey(
  active: number,
  count: number,
  event: Pick<KeyboardEvent, 'key' | 'metaKey'>
): number | null {
  if (count === 0) return null
  switch (event.key) {
    case 'ArrowDown':
      return event.metaKey ? count - 1 : (active + 1) % count
    case 'ArrowUp':
      return event.metaKey ? 0 : (active - 1 + count) % count
    default:
      return null
  }
}
