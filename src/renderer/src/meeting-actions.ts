import type { Folder, Meeting } from '../../engine/types'
import type { ContextMenuItem } from '../../shared/ipc'
import { errorText, UNTITLED } from './format'

/** Ids of the Folder menu's items: the Folder's id after it ("move:" alone is no Folder). */
const MOVE = 'move:'

/**
 * The Folders a Meeting can be moved to, as native menu items: No Folder, then each Folder, the
 * one it is in checked. The Meeting row's "Move to Folder" submenu and the detail's Folder chip
 * both show it.
 */
export function folderMenu(folders: Folder[], currentId: string | null): ContextMenuItem[] {
  return [
    { id: MOVE, label: 'No Folder', checked: currentId === null },
    ...(folders.length > 0 ? [{ type: 'separator' } as const] : []),
    ...folders.map((f) => ({ id: MOVE + f.id, label: f.name, checked: currentId === f.id }))
  ]
}

/** The Folder a menu answer picked (null for No Folder), or null when it picked no Folder item. */
export function folderChoice(choice: string | null): { folderId: string | null } | null {
  if (!choice?.startsWith(MOVE)) return null
  return { folderId: choice.slice(MOVE.length) || null }
}

/**
 * Asks with a native sheet, then deletes the Meeting for good. Resolves why it could not be
 * deleted, or null (deleted, or the User said no). The engine's "meeting-deleted" event takes it
 * off the list and closes it if it is open.
 */
export async function confirmAndDeleteMeeting(
  meeting: Pick<Meeting, 'id' | 'title'>
): Promise<string | null> {
  const api = window.meetingCopilot
  const title = meeting.title ?? UNTITLED
  const confirmed = await api.confirm({
    message: `Delete “${title}”?`,
    detail: 'Its transcript and everything produced from it are deleted. This cannot be undone.',
    confirm: 'Delete Meeting'
  })
  if (!confirmed) return null
  try {
    await api.deleteMeeting(meeting.id)
    return null
  } catch (error) {
    return `Could not delete “${title}”: ${errorText(error)}`
  }
}
