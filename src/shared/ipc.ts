// Contract between the renderer and the main process. The bridge only forwards
// calls and events to the Meeting engine; it holds no domain logic.
import type {
  CopyablePart,
  EngineEvent,
  ExportSettings,
  Meeting,
  MeetingDetail,
  SearchHit
} from '../engine/types'

export const IpcChannel = {
  listMeetings: 'meetings:list',
  getMeeting: 'meetings:get',
  searchMeetings: 'meetings:search',
  deleteMeeting: 'meetings:delete',
  importAudioFiles: 'meetings:import-audio-files',
  regenerateSummary: 'meetings:regenerate-summary',
  renameMeeting: 'meetings:rename',
  exportMeeting: 'meetings:export',
  copyMeetingText: 'meetings:copy-text',
  getExportSettings: 'settings:get-export',
  setExportSettings: 'settings:set-export',
  chooseExportFolder: 'settings:choose-export-folder',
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
  /**
   * Asks the User where to save the Meeting's Markdown (suggesting a name from its date and
   * title) and writes it there. Resolves with the file path, or null when the User cancels.
   */
  exportMeeting(id: string): Promise<string | null>
  /** Puts the Meeting's Summary or Final Transcript, as Markdown, on the clipboard. */
  copyMeetingText(id: string, part: CopyablePart): Promise<void>
  getExportSettings(): Promise<ExportSettings>
  /** The engine refuses to turn auto-export on without an absolute folder. */
  setExportSettings(settings: ExportSettings): Promise<void>
  /** Asks the User to pick a folder; resolves with its path, or null when the User cancels. */
  chooseExportFolder(): Promise<string | null>
  /** Returns a function that unsubscribes. */
  onEngineEvent(listener: (event: EngineEvent) => void): () => void
}
