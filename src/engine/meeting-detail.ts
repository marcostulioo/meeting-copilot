import { suggestSpeakerNames } from './name-suggestions'
import type { Store } from './store'
import type { Meeting, MeetingDetail, NameSuggestion, Speaker } from './types'
import { USER_SPEAKER, userSpeakerName } from './user-name'

export { USER_SPEAKER }

/** The Speakers of a Meeting the User can name, with their names: never "Me". */
export const nameableSpeakers = (store: Store, id: string): Speaker[] =>
  store.getSpeakers(id).filter((speaker) => speaker.label !== USER_SPEAKER)

/**
 * The names the Final Transcript suggests for the Speakers the User has not named yet, from its
 * text alone (see name-suggestions.ts); none until the Meeting is ready. A name another Speaker
 * already has, or the User's own, is never suggested.
 */
export function nameSuggestionsOf(store: Store, meeting: Meeting): NameSuggestion[] {
  if (meeting.stage !== 'ready') return []
  const speakers = nameableSpeakers(store, meeting.id)
  const userName = userSpeakerName(store.getSetting('userName'))
  return suggestSpeakerNames({
    segments: store.getLabeledText(meeting.id),
    unnamed: speakers.filter((s) => s.name === s.label).map((s) => s.label),
    taken: [
      ...speakers.filter((s) => s.name !== s.label).map((s) => s.name),
      ...(userName === USER_SPEAKER ? [] : [userName])
    ],
    participants: store.getParticipants(meeting.id),
    dismissed: store.getDismissedNameSuggestions(meeting.id)
  })
}

/**
 * Everything stored about one Meeting, as the app and the readers outside it show it: its
 * Final Transcript with the names the User gave its Speakers, the Speakers the User can name
 * (never "Me"), its Summary, User Notes, participants and the names suggested for its unnamed
 * Speakers. Undefined when there is no such Meeting.
 */
export function readMeetingDetail(store: Store, id: string): MeetingDetail | undefined {
  const meeting = store.getMeeting(id)
  return (
    meeting && {
      ...meeting,
      finalTranscript: store.getFinalTranscript(id),
      speakers: nameableSpeakers(store, id),
      summary: store.getSummary(id),
      userNotes: store.getUserNotes(id),
      summaryTemplate: store.getSummaryTemplate(id),
      participants: store.getParticipants(id),
      nameSuggestions: nameSuggestionsOf(store, meeting)
    }
  )
}
