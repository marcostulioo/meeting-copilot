import { useState } from 'react'
import type { Folder, FolderRef } from '../../engine/types'
import { errorText } from './format'
import { FolderIcon, PlusIcon } from './icons'

/** The drag data type that carries a Meeting's ID from the list to a Folder. */
export const MEETING_DRAG_TYPE = 'application/x-meeting-copilot-meeting'

/**
 * The sidebar's Folders: each with its icon and Meeting count, to filter the Meeting list by,
 * and "New Folder". A right click on a Folder offers Rename and Delete (native menu); dropping a
 * Meeting on a Folder moves it there.
 */
export function FolderList({
  folders,
  selectedId,
  creating,
  onCreatingChange,
  onSelect,
  onChanged,
  onDeleted,
  onMove
}: {
  folders: Folder[]
  /** The Folder the list shows, highlighted; null for none. */
  selectedId: string | null
  /** Whether the "New Folder" name field is open (the app menu opens it too). */
  creating: boolean
  onCreatingChange(creating: boolean): void
  onSelect(folderId: string): void
  /** After a Folder was created, renamed or deleted. */
  onChanged(): Promise<void>
  onDeleted(folderId: string): void
  onMove(meetingId: string, folderId: string | null): Promise<void>
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function create(name: string): Promise<void> {
    const folder = await api.createFolder(name)
    await onChanged()
    onSelect(folder.id)
  }

  async function rename(folder: Folder, name: string): Promise<void> {
    await api.renameFolder(folder.id, name)
    await onChanged()
  }

  async function remove(folder: Folder): Promise<void> {
    const meetings = folder.meetingCount === 1 ? '1 Meeting' : `${folder.meetingCount} Meetings`
    const confirmed = await api.confirm({
      message: `Delete the Folder “${folder.name}”?`,
      detail: `Its ${meetings} stay, in no Folder.`,
      confirm: 'Delete Folder'
    })
    if (!confirmed) return
    try {
      await api.deleteFolder(folder.id)
      onDeleted(folder.id)
      await onChanged()
    } catch (failure) {
      setError(`Could not delete the Folder “${folder.name}”: ${errorText(failure)}`)
    }
  }

  async function showMenu(folder: Folder): Promise<void> {
    setError(null)
    const choice = await api.showContextMenu([
      { id: 'rename', label: 'Rename…' },
      { type: 'separator' },
      { id: 'delete', label: 'Delete…' }
    ])
    if (choice === 'rename') setRenamingId(folder.id)
    else if (choice === 'delete') await remove(folder)
  }

  return (
    <section className="folders" aria-labelledby="folders-heading">
      <h2 id="folders-heading" className="sidebar-heading">
        Folders
      </h2>
      <ul className="sidebar-list" aria-label="Folders">
        {folders.map((folder) =>
          folder.id === renamingId ? (
            <li key={folder.id}>
              <NameForm
                initial={folder.name}
                submit="Save"
                onSubmit={(name) => rename(folder, name)}
                onClose={() => setRenamingId(null)}
              />
            </li>
          ) : (
            <FolderRow
              key={folder.id}
              label={folder.name}
              count={folder.meetingCount}
              active={folder.id === selectedId}
              onClick={() => onSelect(folder.id)}
              onContextMenu={() => void showMenu(folder)}
              onDropMeeting={(meetingId) => void onMove(meetingId, folder.id)}
            />
          )
        )}
      </ul>
      {creating ? (
        <NameForm submit="Create" onSubmit={create} onClose={() => onCreatingChange(false)} />
      ) : (
        <button
          type="button"
          className="sidebar-item new-folder"
          onClick={() => onCreatingChange(true)}
        >
          <PlusIcon />
          <span className="sidebar-label">New Folder</span>
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  )
}

function FolderRow({
  label,
  count,
  active,
  onClick,
  onContextMenu,
  onDropMeeting
}: {
  label: string
  count: number
  active: boolean
  onClick(): void
  onContextMenu(): void
  onDropMeeting(meetingId: string): void
}): React.JSX.Element {
  const drop = useMeetingDrop(onDropMeeting)
  const classes = ['sidebar-item', active && 'selected', drop.over && 'drop-target']
  return (
    <li>
      <button
        type="button"
        className={classes.filter(Boolean).join(' ')}
        aria-pressed={active}
        onClick={onClick}
        onContextMenu={(event) => {
          event.preventDefault()
          onContextMenu()
        }}
        {...drop.handlers}
      >
        <FolderIcon />
        <span className="sidebar-label">{label}</span>
        <span className="folder-count">{count}</span>
      </button>
    </li>
  )
}

/**
 * Makes an element a place to drop a Meeting dragged from the list: `over` while one hovers it.
 * Anything else dragged (a file) is ignored.
 */
export function useMeetingDrop(onDropMeeting: (meetingId: string) => void): {
  over: boolean
  handlers: Pick<React.DOMAttributes<HTMLElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>
} {
  const [over, setOver] = useState(false)
  return {
    over,
    handlers: {
      onDragOver(event) {
        if (!event.dataTransfer.types.includes(MEETING_DRAG_TYPE)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(true)
      },
      onDragLeave: () => setOver(false),
      onDrop(event) {
        setOver(false)
        const meetingId = event.dataTransfer.getData(MEETING_DRAG_TYPE)
        if (!meetingId) return
        event.preventDefault()
        onDropMeeting(meetingId)
      }
    }
  }
}

/** A one-field form for a Folder name; the engine checks the name. Escape or Cancel closes it. */
function NameForm({
  submit,
  initial = '',
  onSubmit,
  onClose
}: {
  submit: string
  initial?: string
  onSubmit(name: string): Promise<void>
  onClose(): void
}): React.JSX.Element {
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState<string | null>(null)

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    try {
      await onSubmit(draft)
      onClose()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <form className="folder-form" onSubmit={save}>
      <input
        aria-label="Folder name"
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
      />
      <div className="folder-form-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" disabled={draft.trim() === ''}>
          {submit}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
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
        <option value="">No Folder</option>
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
