// Contract between the renderer and the main process. The bridge only forwards
// calls and events to the Meeting engine; it holds no domain logic.
import type { EngineEvent, Meeting, MeetingDetail, SearchHit } from '../engine/types'

export const IpcChannel = {
  listMeetings: 'meetings:list',
  getMeeting: 'meetings:get',
  searchMeetings: 'meetings:search',
  deleteMeeting: 'meetings:delete',
  importAudioFiles: 'meetings:import-audio-files',
  regenerateSummary: 'meetings:regenerate-summary',
  renameMeeting: 'meetings:rename',
  engineEvent: 'engine:event'
} as const

export interface ImportResult {
  imported: Meeting[]
  /** Files the engine refused, with the reason. */
  failed: { filePath: string; reason: string }[]
}

export interface MeetingCopilotApi {
  listMeetings(): Promise<Meeting[]>
  getMeeting(id: string): Promise<MeetingDetail | undefined>
  searchMeetings(query: string): Promise<SearchHit[]>
  deleteMeeting(id: string): Promise<void>
  /** Asks the User to pick audio files and imports each one. */
  importAudioFiles(): Promise<ImportResult>
  /** Generates the Meeting's Summary again; progress arrives as engine events. */
  regenerateSummary(id: string): Promise<void>
  /** Sets the title the User chose; the engine refuses a blank one. */
  renameMeeting(id: string, title: string): Promise<void>
  /** Returns a function that unsubscribes. */
  onEngineEvent(listener: (event: EngineEvent) => void): () => void
}
