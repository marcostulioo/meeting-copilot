// Contract between the renderer and the main process. The bridge only forwards
// calls and events to the Meeting engine; it holds no domain logic.
import type { EngineEvent, Meeting, MeetingDetail } from '../engine/types'

export const IpcChannel = {
  listMeetings: 'meetings:list',
  getMeeting: 'meetings:get',
  importAudioFiles: 'meetings:import-audio-files',
  engineEvent: 'engine:event'
} as const

export interface MeetingCopilotApi {
  listMeetings(): Promise<Meeting[]>
  getMeeting(id: string): Promise<MeetingDetail | undefined>
  /** Asks the User to pick audio files and imports each one. Resolves with the new Meetings. */
  importAudioFiles(): Promise<Meeting[]>
  /** Returns a function that unsubscribes. */
  onEngineEvent(listener: (event: EngineEvent) => void): () => void
}
