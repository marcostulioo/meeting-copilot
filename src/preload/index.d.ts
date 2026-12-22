import type { MeetingCopilotApi } from '../shared/ipc'

declare global {
  interface Window {
    meetingCopilot: MeetingCopilotApi
  }
}
