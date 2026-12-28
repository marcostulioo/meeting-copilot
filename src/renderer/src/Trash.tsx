import type { TrashedMeeting } from '../../engine/types'
import type { ContextMenuItem } from '../../shared/ipc'
import { errorText, formatDate, formatDuration, UNTITLED } from './format'
import { confirmAndDeleteNow, type DeleteOutcome } from './meeting-actions'
import { MENU_SYMBOL } from './menu-symbols'
import { daysLeftText, trashedOnText } from './trash-view'

/** What the Trash says after an action: a failure, as the Meeting list shows its notices. */
type Notify = (notice: { text: string; failed: boolean }) => void

/** Restores the Meeting; resolves why it could not, or null. */
async function restore(meeting: TrashedMeeting): Promise<DeleteOutcome> {
  try {
    await window.meetingCopilot.restoreMeeting(meeting.id)
    return null
  } catch (error) {
    return {
      text: `Could not restore “${meeting.title ?? UNTITLED}”: ${errorText(error)}`,
      failed: true
    }
  }
}

/**
 * Empty Trash: asks with a native sheet, then deletes every Meeting in the Trash for good.
 * Resolves why it could not, or null (emptied, or the User said no).
 */
export async function confirmAndEmptyTrash(count: number): Promise<DeleteOutcome> {
  const api = window.meetingCopilot
  const confirmed = await api.confirm({
    message: 'Empty the Trash?',
    detail: `${count === 1 ? 'The Meeting in it is' : `The ${count} Meetings in it are`} deleted for good, with everything produced from them. This cannot be undone.`,
    confirm: 'Empty Trash'
  })
  if (!confirmed) return null
  try {
    await api.emptyTrash()
    return null
  } catch (error) {
    return { text: `Could not empty the Trash: ${errorText(error)}`, failed: true }
  }
}

/**
 * The Meetings in the Trash, the last one moved there first, each with when it was moved there
 * and how long it has left. A row selects the Meeting; its context menu restores it or deletes it
 * now.
 */
export function TrashList({
  meetings,
  selectedId,
  onSelect,
  notify,
  now = new Date()
}: {
  meetings: TrashedMeeting[]
  selectedId: string | null
  onSelect(meetingId: string): void
  notify: Notify
  /** Now, for the days left (tests may pin it). */
  now?: Date
}): React.JSX.Element {
  async function showMenu(meeting: TrashedMeeting): Promise<void> {
    const items: ContextMenuItem[] = [
      { id: 'restore', label: 'Restore', symbol: MENU_SYMBOL.restore },
      { type: 'separator' },
      { id: 'delete-now', label: 'Delete Now…', symbol: MENU_SYMBOL.deleteNow }
    ]
    const choice = await window.meetingCopilot.showContextMenu(items)
    let outcome: DeleteOutcome = null
    if (choice === 'restore') outcome = await restore(meeting)
    else if (choice === 'delete-now') outcome = await confirmAndDeleteNow(meeting)
    if (outcome) notify(outcome)
  }

  return (
    <ul className="meeting-list trash-list" aria-label="Meetings in the Trash">
      {meetings.map((meeting) => {
        const selected = meeting.id === selectedId
        return (
          <li key={meeting.id}>
            <button
              type="button"
              className={selected ? 'meeting-item selected' : 'meeting-item'}
              aria-current={selected ? 'true' : undefined}
              onClick={() => onSelect(meeting.id)}
              onContextMenu={(event) => {
                event.preventDefault()
                void showMenu(meeting)
              }}
            >
              <span className="meeting-row-line">
                <span className="meeting-title">{meeting.title ?? UNTITLED}</span>
                <span className="meeting-duration">{formatDuration(meeting.durationMs)}</span>
              </span>
              <span className="meeting-row-line">
                <span className="meeting-preview">{trashedOnText(meeting.trashedAt)}</span>
                <span className="meeting-when trash-days-left">
                  {daysLeftText(meeting.purgeAt, now)}
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * A Meeting in the Trash in the content pane: what it was, how long it has left, and Restore or
 * Delete Now. Its transcript stays hidden until it is restored, as nothing reads it in the Trash.
 */
export function TrashDetail({
  meeting,
  onRestored,
  notify,
  now = new Date()
}: {
  meeting: TrashedMeeting
  /** After a restore, e.g. to show the Meeting where it is back. */
  onRestored(meetingId: string): void
  notify: Notify
  now?: Date
}): React.JSX.Element {
  const title = meeting.title ?? UNTITLED

  async function restoreIt(): Promise<void> {
    const failure = await restore(meeting)
    if (failure) notify(failure)
    else onRestored(meeting.id)
  }

  async function deleteNow(): Promise<void> {
    const failure = await confirmAndDeleteNow(meeting)
    if (failure) notify(failure)
  }

  return (
    <section className="trash-detail" aria-label={title}>
      <header className="detail-header">
        <h2 className="detail-title">{title}</h2>
        <div className="detail-meta">
          <time dateTime={meeting.createdAt}>{formatDate(meeting.createdAt)}</time>
          <span aria-hidden="true">·</span>
          <span>{formatDuration(meeting.durationMs)}</span>
          <span aria-hidden="true">·</span>
          <span>{meeting.source === 'imported' ? 'Imported' : 'Recorded'}</span>
        </div>
      </header>
      <p className="trash-detail-status">
        {trashedOnText(meeting.trashedAt)} · {daysLeftText(meeting.purgeAt, now)}
      </p>
      <p className="empty">
        Restore it to read its transcript and Summary, search it and ask about it again.
      </p>
      <div className="trash-detail-actions">
        <button type="button" className="primary" onClick={() => void restoreIt()}>
          Restore
        </button>
        <button type="button" className="danger" onClick={() => void deleteNow()}>
          Delete Now…
        </button>
      </div>
    </section>
  )
}
