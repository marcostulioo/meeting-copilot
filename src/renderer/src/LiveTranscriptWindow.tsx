import { useEffect, useRef, useState } from 'react'
import type { EngineEvent, Segment } from '../../engine/types'
import { errorText, formatTimestamp } from './format'

/** How close to the bottom (px) still counts as following the latest Segment. */
const FOLLOW_SLACK_PX = 24

/** The microphone's Segment first when two start together, as in the Final Transcript. */
const channelRank = (segment: Segment): number => (segment.channel === 'system' ? 1 : 0)

/** Adds Segments, each replacing an earlier version with the same id. */
function upsert(shown: Map<number, Segment>, segments: Segment[]): Map<number, Segment> {
  const next = new Map(shown)
  for (const segment of segments) next.set(segment.id, segment)
  return next
}

const inTimeOrder = (segments: Map<number, Segment>): Segment[] =>
  [...segments.values()].sort(
    (a, b) => a.startMs - b.startMs || channelRank(a) - channelRank(b) || a.id - b.id
  )

/** Whether the event says the Meeting is no longer recording. */
const endsRecording = (event: EngineEvent, meetingId: string): boolean =>
  (event.type === 'meeting-deleted' && event.meetingId === meetingId) ||
  (event.type === 'meeting-stage-changed' &&
    event.meetingId === meetingId &&
    event.stage !== 'recording')

/**
 * The small floating window shown while a Meeting is recorded: its Provisional Transcript as it
 * is produced, and a stop button. It closes itself once the Meeting stops (from here or
 * anywhere else); closing it does not stop the Meeting.
 */
export function LiveTranscriptWindow(): React.JSX.Element {
  // Read on render rather than at import time, so tests can install a fake preload API.
  const api = window.meetingCopilot
  /** undefined while loading; null when no Meeting is being recorded. */
  const [meetingId, setMeetingId] = useState<string | null | undefined>(undefined)
  const [segments, setSegments] = useState(new Map<number, Segment>())
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)
  const following = useRef(true)
  const latest = useRef<HTMLLIElement>(null)

  useEffect(() => {
    let active = true
    /** The Meeting shown; undefined while it is being looked up. */
    let shownId: string | null | undefined
    /** Segments announced while looking it up; the snapshot read afterwards is newer. */
    let early: Extract<EngineEvent, { type: 'provisional-segments' }>[] = []

    async function findRecordingMeeting(): Promise<void> {
      shownId = undefined
      const meetings = await api.listMeetings()
      const live = meetings.find((m) => m.source === 'live' && m.stage === 'recording')
      const snapshot = live ? await api.getProvisionalTranscript(live.id) : []
      if (!active) return
      shownId = live?.id ?? null
      const announced = early.filter((e) => e.meetingId === shownId).flatMap((e) => e.segments)
      early = []
      setSegments(upsert(upsert(new Map(), announced), snapshot))
      setMeetingId(shownId)
    }

    const unsubscribe = api.onEngineEvent((event) => {
      if (event.type === 'provisional-segments') {
        if (shownId === undefined) early.push(event)
        else if (event.meetingId === shownId) setSegments((shown) => upsert(shown, event.segments))
      } else if (shownId && endsRecording(event, shownId)) {
        window.close()
      } else if (
        shownId === null &&
        event.type === 'meeting-stage-changed' &&
        event.stage === 'recording'
      ) {
        void findRecordingMeeting()
      }
    })
    void findRecordingMeeting()
    return () => {
      active = false
      unsubscribe()
    }
  }, [api])

  // Keeps the latest Segment in view while the User follows along at the bottom.
  useEffect(() => {
    if (following.current) latest.current?.scrollIntoView({ block: 'end' })
  }, [segments])

  function scrolled(event: React.UIEvent<HTMLDivElement>): void {
    const { scrollTop, clientHeight, scrollHeight } = event.currentTarget
    following.current = scrollTop + clientHeight >= scrollHeight - FOLLOW_SLACK_PX
  }

  async function stop(id: string): Promise<void> {
    setStopping(true)
    setStopError(null)
    try {
      // The engine announces the stop; this window closes then.
      await api.stopMeeting(id)
    } catch (error) {
      setStopError(errorText(error))
      setStopping(false)
    }
  }

  const shown = inTimeOrder(segments)
  return (
    <div className="live">
      <header className="live-header">
        <h1>Live transcript</h1>
        {meetingId && (
          <button
            type="button"
            className="live-stop"
            disabled={stopping}
            onClick={() => void stop(meetingId)}
          >
            {stopping ? 'Stopping…' : 'Stop Meeting'}
          </button>
        )}
      </header>
      {stopError && <p className="error">Could not stop: {stopError}</p>}
      {meetingId === null ? (
        <p className="empty">No Meeting is being recorded.</p>
      ) : (
        <div className="live-scroller" onScroll={scrolled}>
          {meetingId && shown.length === 0 && <p className="empty">Listening…</p>}
          <ol className="live-transcript" aria-label="Provisional Transcript">
            {shown.map((segment, index) => (
              <li
                key={segment.id}
                className="live-segment"
                ref={index === shown.length - 1 ? latest : undefined}
              >
                <span className="segment-speaker">{segment.speaker}</span>
                <span className="segment-time">{formatTimestamp(segment.startMs)}</span>
                <span className="segment-text">{segment.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <footer className="live-footer">
        Provisional: the Final Transcript replaces it once the Meeting stops.
      </footer>
    </div>
  )
}
