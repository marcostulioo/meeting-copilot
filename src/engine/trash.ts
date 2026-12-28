// The Trash (ticket 46): a deleted Meeting waits here, restorable, until the hourly housekeeping
// deletes it for good. These are its rules; the engine applies them and the store keeps the stamp.
import type { Store, StoredTrashedMeeting } from './store'
import type { MeetingPresence, MeetingStage, TrashedMeeting } from './types'

/** How long a Meeting stays in the Trash before it is deleted for good. */
export const TRASH_RETENTION_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

/** When a Meeting moved to the Trash at `trashedAt` is deleted for good (ISO 8601). */
export const purgeAtOf = (trashedAt: string): string =>
  new Date(Date.parse(trashedAt) + TRASH_RETENTION_DAYS * DAY_MS).toISOString()

/** A stored Meeting in the Trash as the engine shows it, with when it will be deleted for good. */
export const toTrashedMeeting = (meeting: StoredTrashedMeeting): TrashedMeeting => ({
  ...meeting,
  purgeAt: purgeAtOf(meeting.trashedAt)
})

/** Whether a Meeting moved to the Trash at `trashedAt` is due to be deleted for good at `now`. */
export const isDueForPurge = (trashedAt: string, now: Date): boolean =>
  Date.parse(purgeAtOf(trashedAt)) <= now.getTime()

/** Where the Meeting with this ID stands: shown, in the Trash, or not there at all. */
export function meetingPresence(store: Store, id: string): MeetingPresence {
  if (store.getMeeting(id)) return 'present'
  return store.getTrashedMeeting(id) ? 'trashed' : 'unknown'
}

/**
 * Stages a Meeting cannot be moved to the Trash in: it is being recorded or processed, and the
 * work in flight would write to a Meeting the User expects gone. It can still be deleted now.
 */
const UNTRASHABLE_STAGES: MeetingStage[] = [
  'recording',
  'transcribing',
  'separating-speakers',
  'summarizing'
]

/** Whether a Meeting at this stage can be moved to the Trash (otherwise only deleted now). */
export const canTrash = (stage: MeetingStage): boolean => !UNTRASHABLE_STAGES.includes(stage)

/** Why a Meeting at this stage cannot be moved to the Trash. */
export const TRASH_REFUSED =
  'A Meeting being recorded or processed cannot be moved to the Trash: wait until it is ready, or delete it now'
