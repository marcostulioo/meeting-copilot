import { useState } from 'react'
import type { Meeting } from '../../engine/types'
import { errorText, formatDate, formatDuration, UNTITLED } from './format'

/**
 * The Meetings Meeting Copilot quit before finishing (a crash, a shutdown), each with what to
 * do about it: finish it from the audio saved so far, or discard it. Hidden when there are none.
 */
export function InterruptedMeetings({
  meetings
}: {
  meetings: Meeting[]
}): React.JSX.Element | null {
  if (meetings.length === 0) return null
  const one = meetings.length === 1
  return (
    <section className="interrupted" aria-label="Interrupted Meetings">
      <p>
        Meeting Copilot quit before finishing {one ? '1 Meeting' : `${meetings.length} Meetings`}.
        Finish {one ? 'it' : 'each'} from the audio saved so far, or discard it.
      </p>
      <ul>
        {meetings.map((meeting) => (
          <InterruptedMeeting key={meeting.id} meeting={meeting} />
        ))}
      </ul>
    </section>
  )
}

function InterruptedMeeting({ meeting }: { meeting: Meeting }): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<void>, failure: string): Promise<void> {
    setError(null)
    setConfirming(false)
    try {
      await action()
    } catch (problem) {
      setError(`${failure}: ${errorText(problem)}`)
    }
  }

  // The engine's stage and "meeting-deleted" events take the Meeting off the banner.
  const finish = (): Promise<void> =>
    run(() => window.meetingCopilot.finishMeeting(meeting.id), 'Could not finish it')
  const discard = (): Promise<void> =>
    run(() => window.meetingCopilot.deleteMeeting(meeting.id), 'Could not discard it')

  return (
    <li>
      <span className="meeting-title">{meeting.title ?? UNTITLED}</span>
      <span className="meeting-meta">
        {formatDate(meeting.createdAt)} · {formatDuration(meeting.durationMs)} saved
      </span>
      {confirming ? (
        <div className="interrupted-actions" role="group" aria-label="Discard this Meeting?">
          <p>Discard this Meeting and its audio for good?</p>
          <button type="button" className="danger" onClick={discard}>
            Discard
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            Keep it
          </button>
        </div>
      ) : (
        <div className="interrupted-actions">
          <button type="button" onClick={finish}>
            Finish
          </button>
          <button type="button" onClick={() => setConfirming(true)}>
            Discard…
          </button>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </li>
  )
}
