// A read-only view of the Meetings for processes outside the app, such as the MCP server an
// assistant (e.g. Claude Desktop) starts. It reads the database the app writes, while the app
// runs, and never writes to it: no migration, no secrets, no audio. The only Setting it reads
// is the User's name, which the Speaker "Me" is shown as.
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readMeetingDetail } from './meeting-detail'
import { DATABASE_FILE, Store, type StoredActionItem } from './store'
import { meetingPresence } from './trash'
import type {
  Folder,
  FolderScope,
  Meeting,
  MeetingDetail,
  MeetingPresence,
  SearchHit
} from './types'

export type { StoredActionItem }

/** Like the app, the reader never shows a Meeting in the Trash: every read below leaves them out. */
export interface MeetingReader {
  /** Every Meeting, newest first; with a scope, those of one Folder or of none. */
  listMeetings(scope?: FolderScope): Meeting[]
  /** Everything about one Meeting, as the app shows it; undefined when there is none. */
  getMeeting(id: string): MeetingDetail | undefined
  /** Whether the ID is a Meeting, one in the Trash, or none, to say why `getMeeting` has none. */
  meetingPresence(id: string): MeetingPresence
  /**
   * As the app's search: title, User Notes and Final Transcript matches, best first, within
   * the scope's Folder (or none) when there is one; at most `limit` hits (the app's 50 by
   * default).
   */
  searchMeetings(query: string, scope?: FolderScope, limit?: number): SearchHit[]
  /** Every Action Item of every Summary, newest Meeting first; with a scope, of one Folder's. */
  listActionItems(scope?: FolderScope): StoredActionItem[]
  /** Every Folder, in reading order, with how many Meetings it holds. */
  listFolders(): Folder[]
  /** Lets go of the database. */
  close(): void
}

/**
 * A reader over the database in the app's data folder. It opens the database on first use,
 * and again on the next use after that failed (e.g. the app had not created it yet), so it can
 * start before the app ever ran. Each read throws a reason the User can act on when the
 * database is missing or older than this code.
 */
export function openMeetingReader(dataDir: string): MeetingReader {
  const path = join(dataDir, DATABASE_FILE)
  let store: Store | undefined
  let closed = false

  const open = (): Store => {
    if (closed) throw new Error('The Meeting reader has been closed')
    if (store) return store
    // A read-only open would fail anyway; checking first gives the reason.
    if (!existsSync(path)) {
      throw new Error(
        `No Meetings yet: Meeting Copilot has not created its database in ${dataDir}. Record or import a Meeting in the app first.`
      )
    }
    store = new Store(path, { readOnly: true })
    return store
  }

  return {
    listMeetings: (scope) => open().listMeetings(scope),
    getMeeting: (id) => readMeetingDetail(open(), id),
    meetingPresence: (id) => meetingPresence(open(), id),
    searchMeetings: (query, scope, limit) => open().search(query, scope, limit),
    listActionItems: (scope) => open().listActionItems(scope),
    listFolders: () => open().listFolders(),
    close() {
      closed = true
      store?.close()
      store = undefined
    }
  }
}
