import { canTrash } from '../../engine/trash'
import type { Folder, Meeting, MeetingStage } from '../../engine/types'
import type { ContextMenuItem } from '../../shared/ipc'
import { errorText, UNTITLED } from './format'
import { MENU_SYMBOL } from './menu-symbols'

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

/** What a delete answers: what to say (null: nothing, e.g. the User said no), and whether it failed. */
export type DeleteOutcome = { text: string; failed: boolean } | null

/**
 * The Delete item of a Meeting's menus: Move to Trash, or Delete Now… for a Meeting being
 * recorded or processed, which cannot go to the Trash.
 */
export const deleteMenuItem = (stage: MeetingStage): ContextMenuItem =>
  canTrash(stage)
    ? { id: 'delete', label: 'Move to Trash', symbol: MENU_SYMBOL.moveToTrash }
    : { id: 'delete', label: 'Delete Now…', symbol: MENU_SYMBOL.deleteNow }

/**
 * Delete from the row menu or the detail's More menu: moves the Meeting to the Trash at once (it
 * can be restored, so nothing asks first), or, for one being recorded or processed, asks with a
 * native sheet and deletes it for good. The engine's "meeting-trashed" or "meeting-deleted"
 * event takes it off the list and closes it if it is open.
 */
export async function deleteMeeting(
  meeting: Pick<Meeting, 'id' | 'title' | 'stage'>
): Promise<DeleteOutcome> {
  const title = meeting.title ?? UNTITLED
  if (!canTrash(meeting.stage)) {
    return confirmAndDeleteNow(
      meeting,
      'A Meeting being recorded or processed cannot go to the Trash. It is deleted for good, with its transcript and everything produced from it. This cannot be undone.'
    )
  }
  try {
    await window.meetingCopilot.trashMeeting(meeting.id)
    return { text: `Moved “${title}” to the Trash.`, failed: false }
  } catch (error) {
    return { text: `Could not move “${title}” to the Trash: ${errorText(error)}`, failed: true }
  }
}

/** Delete Now: asks with a native sheet, then deletes the Meeting for good. */
export async function confirmAndDeleteNow(
  meeting: Pick<Meeting, 'id' | 'title'>,
  detail = 'It is deleted for good, with its transcript, Summary and any audio kept. This cannot be undone.'
): Promise<DeleteOutcome> {
  const api = window.meetingCopilot
  const title = meeting.title ?? UNTITLED
  const confirmed = await api.confirm({
    message: `Delete “${title}” now?`,
    detail,
    confirm: 'Delete Now'
  })
  if (!confirmed) return null
  try {
    await api.deleteMeeting(meeting.id)
    return null
  } catch (error) {
    return { text: `Could not delete “${title}”: ${errorText(error)}`, failed: true }
  }
}
