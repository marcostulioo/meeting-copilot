import type { Store } from './store'
import type { MeetingDetail } from './types'

/** The Speaker of a live Meeting's microphone Channel: the User, who is never renamed. */
export const USER_SPEAKER = 'Me'

/**
 * Everything stored about one Meeting, as the app and the readers outside it show it: its
 * Final Transcript with the names the User gave its Speakers, the Speakers the User can name
 * (never "Me"), its Summary and User Notes. Undefined when there is no such Meeting.
 */
export function readMeetingDetail(store: Store, id: string): MeetingDetail | undefined {
  const meeting = store.getMeeting(id)
  return (
    meeting && {
      ...meeting,
      finalTranscript: store.getFinalTranscript(id),
      speakers: store.getSpeakers(id).filter((speaker) => speaker.label !== USER_SPEAKER),
      summary: store.getSummary(id),
      userNotes: store.getUserNotes(id)
    }
  )
}
