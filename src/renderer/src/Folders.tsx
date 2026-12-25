import { useState } from 'react'
import type { Folder, FolderRef, FolderScope } from '../../engine/types'
import { errorText } from './format'

/** The drag data type that carries a Meeting's ID from the list to a Folder. */
export const MEETING_DRAG_TYPE = 'application/x-meeting-copilot-meeting'

/** Whether two scopes pick the same Meetings (undefined: all of them). */
const sameScope = (a: FolderScope | undefined, b: FolderScope | undefined): boolean =>
  a === undefined || b === undefined ? a === b : a.folderId === b.folderId

/**
 * The sidebar's Folders: "All Meetings", "No folder" and each Folder with its Meeting count, to
 * filter the history by; "New folder…"; and, for the Folder shown, "Rename…" and "Delete…".
 * Dropping a Meeting on a Folder (or on "No folder") moves it there.
 */
export function FolderList({
  folders,
  scope,
  onSelect,
  onChanged,
  onMove
}: {
  folders: Folder[]
  scope: FolderScope | undefined
  onSelect(scope: FolderScope | undefined): void
  /** After a Folder was created, renamed or deleted. */
  onChanged(): Promise<void>
  onMove(meetingId: string, folderId: string | null): Promise<void>
}): React.JSX.Element {
  const api = window.meetingCopilot
  const selected = scope?.folderId ? folders.find((f) => f.id === scope.folderId) : undefined

  async function create(name: string): Promise<void> {
    const folder = await api.createFolder(name)
    await onChanged()
    onSelect({ folderId: folder.id })
  }

  return (
    <nav className="folders" aria-label="Folders">
      <ul className="folder-list">
        <FolderRow
          label="All Meetings"
          active={scope === undefined}
          onClick={() => onSelect(undefined)}
        />
        <FolderRow
          label="No folder"
          active={sameScope(scope, { folderId: null })}
          onClick={() => onSelect({ folderId: null })}
          onDropMeeting={(meetingId) => void onMove(meetingId, null)}
        />
        {folders.map((folder) => (
          <FolderRow
            key={folder.id}
            label={folder.name}
            count={folder.meetingCount}
            active={sameScope(scope, { folderId: folder.id })}
            onClick={() => onSelect({ folderId: folder.id })}
            onDropMeeting={(meetingId) => void onMove(meetingId, folder.id)}
          />
        ))}
      </ul>
      {selected ? (
        <FolderActions
          key={selected.id}
          folder={selected}
          onChanged={onChanged}
          onDeleted={() => onSelect(undefined)}
        />
      ) : (
        <NameForm action="New folder…" submit="Create" onSubmit={create} />
      )}
    </nav>
  )
}

function FolderRow({
  label,
  count,
  active,
  onClick,
  onDropMeeting
}: {
  label: string
  count?: number
  active: boolean
  onClick(): void
  onDropMeeting?(meetingId: string): void
}): React.JSX.Element {
  const [dropping, setDropping] = useState(false)
  const accepts = (event: React.DragEvent): boolean =>
    onDropMeeting !== undefined && event.dataTransfer.types.includes(MEETING_DRAG_TYPE)
  const classes = ['folder-item', active && 'selected', dropping && 'drop-target']
  return (
    <li>
      <button
        type="button"
        className={classes.filter(Boolean).join(' ')}
        aria-pressed={active}
        onClick={onClick}
        onDragOver={(event) => {
          if (!accepts(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
          setDropping(true)
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          setDropping(false)
          const meetingId = event.dataTransfer.getData(MEETING_DRAG_TYPE)
          if (!onDropMeeting || !meetingId) return
          event.preventDefault()
          onDropMeeting(meetingId)
        }}
      >
        <span className="folder-name">{label}</span>
        {count !== undefined && <span className="folder-count">{count}</span>}
      </button>
    </li>
  )
}

/** A button that opens a one-field form for a Folder name; the engine checks the name. */
function NameForm({
  action,
  submit,
  initial = '',
  onSubmit
}: {
  action: string
  submit: string
  initial?: string
  onSubmit(name: string): Promise<void>
}): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function cancel(): void {
    setDraft(null)
    setError(null)
  }

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (draft === null) return
    try {
      await onSubmit(draft)
      cancel()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  if (draft === null) {
    return (
      <button type="button" className="link-button" onClick={() => setDraft(initial)}>
        {action}
      </button>
    )
  }
  return (
    <form className="folder-form" onSubmit={save}>
      <input
        aria-label="Folder name"
        className="search"
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && cancel()}
      />
      <button type="submit" disabled={draft.trim() === ''}>
        {submit}
      </button>
      <button type="button" onClick={cancel}>
        Cancel
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

/** "Rename…" and "Delete…" (with confirmation) for the Folder the history shows. */
function FolderActions({
  folder,
  onChanged,
  onDeleted
}: {
  folder: Folder
  onChanged(): Promise<void>
  onDeleted(): void
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function rename(name: string): Promise<void> {
    await api.renameFolder(folder.id, name)
    await onChanged()
  }

  async function remove(): Promise<void> {
    setError(null)
    try {
      await api.deleteFolder(folder.id)
      onDeleted()
      await onChanged()
    } catch (failure) {
      setError(errorText(failure))
      setConfirming(false)
    }
  }

  if (confirming) {
    const meetings = folder.meetingCount === 1 ? '1 Meeting' : `${folder.meetingCount} Meetings`
    return (
      <div
        className="folder-actions confirm"
        role="alertdialog"
        aria-label={`Delete the Folder “${folder.name}”?`}
      >
        <p>
          Delete the Folder “{folder.name}”? Its {meetings} stay, in no folder.
        </p>
        <button type="button" className="danger" onClick={remove}>
          Delete Folder
        </button>
        <button type="button" onClick={() => setConfirming(false)}>
          Cancel
        </button>
      </div>
    )
  }
  return (
    <div className="folder-actions">
      <NameForm action="Rename…" submit="Save" initial={folder.name} onSubmit={rename} />
      <button type="button" className="link-button danger" onClick={() => setConfirming(true)}>
        Delete…
      </button>
      {error && <p className="error">Could not delete this Folder: {error}</p>}
    </div>
  )
}

/** The Folder a Meeting is in, as a menu that moves it to another one or to none. */
export function FolderPicker({
  folder,
  folders,
  onMove
}: {
  folder: FolderRef | null
  folders: Folder[]
  onMove(folderId: string | null): Promise<void>
}): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)

  async function move(value: string): Promise<void> {
    setError(null)
    try {
      await onMove(value === '' ? null : value)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <div className="folder-picker">
      <span aria-hidden="true">Folder</span>
      <select
        aria-label="Folder"
        value={folder?.id ?? ''}
        onChange={(event) => void move(event.target.value)}
      >
        <option value="">No folder</option>
        {folders.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      {error && <p className="error">Could not move this Meeting: {error}</p>}
    </div>
  )
}
