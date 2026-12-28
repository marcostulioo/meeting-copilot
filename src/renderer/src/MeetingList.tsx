import { useState } from 'react'
import type { Folder, MeetingListItem, SearchHit, SearchMatch } from '../../engine/types'
import type { ContextMenuItem } from '../../shared/ipc'
import { groupByDay, rowDate, type DayGroupKind } from './day-groups'
import { MEETING_DRAG_TYPE } from './Folders'
import {
  contextCopiedText,
  errorText,
  formatDate,
  formatDuration,
  formatTimestamp,
  UNTITLED
} from './format'
import { StageBadge } from './MeetingView'
import { coloursOfSpeakers } from './speaker-colours'

/** What the User can do to a Meeting from its row's context menu. */
export interface MeetingRowActions {
  /** Moves it to a Folder, or to none for null; a failure shows in the list. */
  move(meetingId: string, folderId: string | null): Promise<void>
  /** After a rename, to list it again. */
  renamed(): Promise<void>
  /** Says something the list shows, e.g. "Copied as context" or why a delete failed. */
  notify(notice: { text: string; failed: boolean }): void
}

/**
 * The Meeting list: Meetings grouped by the User's local day (Today, Yesterday, This week, then
 * by month), each row with its title, duration, one line of its Summary and a dot per Speaker.
 * A row opens the Meeting, can be dragged onto a Folder, and has a context menu (Rename, Move to
 * Folder, Copy as context, Delete). While copying several Meetings as context, ready rows get a
 * checkbox.
 */
export function MeetingList({
  meetings,
  folders,
  selectedId,
  selecting,
  ticked,
  onToggle,
  onOpen,
  actions,
  now = new Date()
}: {
  meetings: MeetingListItem[]
  folders: Folder[]
  selectedId: string | null
  selecting: boolean
  ticked: Set<string>
  onToggle(meetingId: string): void
  onOpen(meetingId: string): void
  actions: MeetingRowActions
  /** Today, for the day groups (tests pin it). */
  now?: Date
}): React.JSX.Element {
  const [renamingId, setRenamingId] = useState<string | null>(null)

  return (
    <ul className="meeting-list" aria-label="Meetings">
      {groupByDay(meetings, now).map((group) => [
        // A heading, not an item: the list's items are its Meetings.
        <li key={`group:${group.label}`} role="presentation" className="day-group">
          <h2>{group.label}</h2>
        </li>,
        ...group.meetings.map((meeting) => (
          <li key={meeting.id} className={selecting ? 'selectable' : undefined}>
            {selecting && meeting.stage === 'ready' && (
              <input
                type="checkbox"
                aria-label={meeting.title ?? UNTITLED}
                checked={ticked.has(meeting.id)}
                onChange={() => onToggle(meeting.id)}
              />
            )}
            {meeting.id === renamingId ? (
              <RenameForm
                meeting={meeting}
                onSaved={actions.renamed}
                onClose={() => setRenamingId(null)}
              />
            ) : (
              <MeetingRow
                meeting={meeting}
                when={group.kind}
                selected={meeting.id === selectedId}
                onOpen={() => onOpen(meeting.id)}
                onContextMenu={() =>
                  void showMeetingMenu(meeting, folders, actions, () => setRenamingId(meeting.id))
                }
              />
            )}
          </li>
        ))
      ])}
    </ul>
  )
}

function MeetingRow({
  meeting,
  when,
  selected,
  onOpen,
  onContextMenu
}: {
  meeting: MeetingListItem
  when: DayGroupKind
  selected: boolean
  onOpen(): void
  onContextMenu(): void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={selected ? 'meeting-item selected' : 'meeting-item'}
      onClick={onOpen}
      onContextMenu={(event) => {
        event.preventDefault()
        onContextMenu()
      }}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(MEETING_DRAG_TYPE, meeting.id)
        event.dataTransfer.effectAllowed = 'move'
      }}
    >
      <span className="meeting-row-line">
        <span className="meeting-title">{meeting.title ?? UNTITLED}</span>
        <span className="meeting-duration">{formatDuration(meeting.durationMs)}</span>
      </span>
      {meeting.preview && <span className="meeting-preview">{meeting.preview}</span>}
      <span className="meeting-row-line">
        <SpeakerDots meeting={meeting} />
        {/* Ready is what a Meeting ends as: only the other stages are worth a badge. */}
        {meeting.stage !== 'ready' && <StageBadge meeting={meeting} />}
        <time className="meeting-when" dateTime={meeting.createdAt}>
          {rowDate(meeting.createdAt, when)}
        </time>
      </span>
    </button>
  )
}

/** One dot per Speaker, in the Speaker palette; "Me" is always graphite. */
function SpeakerDots({ meeting }: { meeting: MeetingListItem }): React.JSX.Element | null {
  const { speakers } = meeting
  if (speakers.length === 0) return null
  const colours = coloursOfSpeakers(speakers)
  return (
    <span
      className="speaker-dots"
      role="img"
      aria-label={`Speakers: ${speakers.map((s) => s.name).join(', ')}`}
    >
      {speakers.map((speaker) => (
        <span
          key={speaker.label}
          className="speaker-dot"
          data-speaker-colour={colours.get(speaker.name)}
          title={speaker.name}
        />
      ))}
    </span>
  )
}

/** Ids of the Meeting menu's items; moving carries the Folder ("move:" alone is no Folder). */
const MOVE = 'move:'

async function showMeetingMenu(
  meeting: MeetingListItem,
  folders: Folder[],
  actions: MeetingRowActions,
  startRenaming: () => void
): Promise<void> {
  const api = window.meetingCopilot
  const current = meeting.folder?.id ?? ''
  const items: ContextMenuItem[] = [
    { id: 'rename', label: 'Rename…' },
    {
      label: 'Move to Folder',
      submenu: [
        { id: MOVE, label: 'No Folder', checked: current === '' },
        ...(folders.length > 0 ? [{ type: 'separator' } as const] : []),
        ...folders.map((f) => ({ id: MOVE + f.id, label: f.name, checked: current === f.id }))
      ]
    },
    // Only a ready Meeting has a Final Transcript to copy.
    { id: 'copy-as-context', label: 'Copy as Context', enabled: meeting.stage === 'ready' },
    { type: 'separator' },
    { id: 'delete', label: 'Delete…' }
  ]
  const choice = await api.showContextMenu(items)
  if (choice === 'rename') startRenaming()
  else if (choice?.startsWith(MOVE)) {
    const folderId = choice.slice(MOVE.length) || null
    if (folderId !== (meeting.folder?.id ?? null)) await actions.move(meeting.id, folderId)
  } else if (choice === 'copy-as-context') {
    try {
      const fit = await api.copyMeetingsAsContext([meeting.id])
      actions.notify({ text: contextCopiedText(fit), failed: false })
    } catch (error) {
      actions.notify({ text: `Could not copy: ${errorText(error)}`, failed: true })
    }
  } else if (choice === 'delete') {
    const title = meeting.title ?? UNTITLED
    const confirmed = await api.confirm({
      message: `Delete “${title}”?`,
      detail: 'Its transcript and everything produced from it are deleted. This cannot be undone.',
      confirm: 'Delete Meeting'
    })
    if (!confirmed) return
    // The engine's "meeting-deleted" event takes it off the list (and closes it if open).
    await api.deleteMeeting(meeting.id).catch((error: unknown) =>
      actions.notify({
        text: `Could not delete “${title}”: ${errorText(error)}`,
        failed: true
      })
    )
  }
}

/** Renames a Meeting in its row; Enter saves, Escape leaves the title as it was. */
function RenameForm({
  meeting,
  onSaved,
  onClose
}: {
  meeting: MeetingListItem
  onSaved(): Promise<void>
  onClose(): void
}): React.JSX.Element {
  const [draft, setDraft] = useState(meeting.title ?? '')
  const [error, setError] = useState<string | null>(null)

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    try {
      await window.meetingCopilot.renameMeeting(meeting.id, draft)
      onClose()
      await onSaved()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <form className="meeting-rename" onSubmit={save}>
      <input
        aria-label="Meeting title"
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
        // Clicking elsewhere leaves the title as it was.
        onBlur={onClose}
      />
      {error && <p className="error">{error}</p>}
    </form>
  )
}

/** Where a hit matched, as the result says it. */
function hitPlace(match: SearchMatch): string {
  switch (match.source) {
    case 'title':
      return 'in the title'
    case 'user-notes':
      return 'in the User Notes'
    case 'segment':
      return `at ${formatTimestamp(match.startMs)}`
  }
}

export function SearchResults({
  query,
  hits,
  onOpen
}: {
  query: string
  hits: SearchHit[]
  onOpen(meetingId: string, match: SearchMatch): void
}): React.JSX.Element {
  if (hits.length === 0) return <p className="empty">No Meetings match “{query.trim()}”.</p>
  return (
    <ul className="meeting-list" aria-label="Search results">
      {hits.map((hit) => {
        const segmentId = hit.match.source === 'segment' ? hit.match.segmentId : null
        return (
          <li key={`${hit.meetingId}:${hit.match.source}:${segmentId ?? ''}`}>
            <button
              type="button"
              className="meeting-item"
              onClick={() => onOpen(hit.meetingId, hit.match)}
            >
              <span className="meeting-title">{hit.meetingTitle ?? UNTITLED}</span>
              <span className="meeting-meta">
                {formatDate(hit.meetingCreatedAt)} · {hitPlace(hit.match)}
                {hit.byMeaning && ' · similar meaning'}
              </span>
              <span className="excerpt">
                {hit.excerpt.map((part, index) =>
                  part.matched ? <mark key={index}>{part.text}</mark> : part.text
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
