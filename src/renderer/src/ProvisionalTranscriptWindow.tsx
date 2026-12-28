import { useEffect, useRef, useState } from 'react'
import type { EngineEvent, FloatingWindowMode, Segment } from '../../engine/types'
import { ElapsedTime } from './ElapsedTime'
import { errorText, formatTimestamp } from './format'
import { LiveRibbon } from './LiveRibbon'
import { coloursOfTranscript } from './speaker-colours'
import { UserNotesField, type UserNotesHandle } from './UserNotesField'
import './floating.css'

/** How close to the bottom (px) still counts as following the latest Segment. */
const FOLLOW_SLACK_PX = 24

/** How long the pill keeps its notes out after the pointer left, so a brief slip does not flicker. */
export const COLLAPSE_AFTER_MS = 300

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

/** The pill's icon (a capsule) and the full window's (a window), drawn in the text colour. */
const PillIcon = (): React.JSX.Element => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <rect x="1.5" y="5.5" width="13" height="5" rx="2.5" fill="none" stroke="currentColor" />
  </svg>
)
const WindowIcon = (): React.JSX.Element => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" />
    <path d="M2.5 6h11" stroke="currentColor" />
  </svg>
)

/**
 * The small floating window shown while a Meeting is recorded. Full: a header with the recording
 * dot, the time, the live ribbon of Speaker turns, Mark and Stop; the Provisional Transcript as
 * it is produced; the User Notes field. As the pill (the mode is remembered): only the header,
 * docked at the screen edge, sliding the notes out while the pointer is over it. It closes
 * itself once the Meeting stops (from here or anywhere else); closing it does not stop the
 * Meeting.
 */
export function ProvisionalTranscriptWindow(): React.JSX.Element {
  // Read on render rather than at import time, so tests can install a fake preload API.
  const api = window.meetingCopilot
  /** undefined while loading; null when no Meeting is being recorded. */
  const [meetingId, setMeetingId] = useState<string | null | undefined>(undefined)
  const [segments, setSegments] = useState(new Map<number, Segment>())
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState<string | null>(null)
  /** The Meeting's User Notes as stored when the window found it (e.g. reopened mid-Meeting). */
  const [savedNotes, setSavedNotes] = useState('')
  /** When the Meeting started recording. */
  const [startedAt, setStartedAt] = useState<string | null>(null)
  const [mode, setMode] = useState<FloatingWindowMode>('full')
  /** Whether the pointer is over the window, and whether the User is in the notes field. */
  const [hovered, setHovered] = useState(false)
  const [inNotes, setInNotes] = useState(false)
  /** Whether the pill shows its notes: at once on hover, a moment after the pointer left. */
  const [expanded, setExpanded] = useState(false)
  const [lastMark, setLastMark] = useState<{ atMs: number; count: number } | null>(null)
  const [markError, setMarkError] = useState<string | null>(null)
  const [markShortcut, setMarkShortcut] = useState<string | null>(null)
  const sentExpanded = useRef(false)
  const notesField = useRef<UserNotesHandle>(null)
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
      const [snapshot, detail] = live
        ? await Promise.all([api.getProvisionalTranscript(live.id), api.getMeeting(live.id)])
        : [[], undefined]
      if (!active) return
      setSavedNotes(detail?.userNotes ?? '')
      setStartedAt(live?.createdAt ?? null)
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

  useEffect(() => {
    let current = true
    void api.getFloatingWindowMode().then((saved) => current && setMode(saved))
    void api.getMarkShortcut().then((status) => current && setMarkShortcut(status.label))
    return () => {
      current = false
    }
  }, [api])

  // The pill slides its notes out at once, and back in only a moment after it is left.
  const wantsNotes = mode === 'pill' && (hovered || inNotes)
  useEffect(() => {
    if (wantsNotes) {
      setExpanded(true)
      return
    }
    const timer = setTimeout(() => setExpanded(false), COLLAPSE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [wantsNotes])

  // The main process grows the pill's window to fit the notes, and shrinks it back.
  useEffect(() => {
    const want = mode === 'pill' && expanded
    if (want === sentExpanded.current) return
    sentExpanded.current = want
    if (mode === 'pill') void api.setFloatingWindowExpanded(want)
  }, [api, mode, expanded])

  // Keeps the latest Segment in view while the User follows along at the bottom.
  useEffect(() => {
    if (following.current) latest.current?.scrollIntoView({ block: 'end' })
  }, [segments])

  function scrolled(event: React.UIEvent<HTMLDivElement>): void {
    const { scrollTop, clientHeight, scrollHeight } = event.currentTarget
    following.current = scrollTop + clientHeight >= scrollHeight - FOLLOW_SLACK_PX
  }

  async function changeMode(next: FloatingWindowMode): Promise<void> {
    // The pill docks away from the pointer: it opens collapsed until the pointer comes back.
    setHovered(false)
    setExpanded(false)
    sentExpanded.current = false
    setMode(next)
    await api.setFloatingWindowMode(next)
  }

  async function mark(id: string): Promise<void> {
    setMarkError(null)
    try {
      const { atMs } = await api.markMoment(id)
      setLastMark((last) => ({ atMs, count: (last?.count ?? 0) + 1 }))
    } catch (error) {
      setMarkError(errorText(error))
    }
  }

  async function stop(id: string): Promise<void> {
    setStopping(true)
    setStopError(null)
    try {
      // Notes typed just before stopping must not wait for a pause the closing window won't see,
      // and must not be lost with it when they could not be saved.
      if (notesField.current && !(await notesField.current.flush())) {
        setStopError('the User Notes were not saved. Try again.')
        setStopping(false)
        return
      }
      // The engine announces the stop; this window closes then.
      await api.stopMeeting(id)
    } catch (error) {
      setStopError(errorText(error))
      setStopping(false)
    }
  }

  const shown = inTimeOrder(segments)
  const colours = coloursOfTranscript(shown)
  const pill = mode === 'pill'
  const notesHidden = pill && !expanded
  return (
    <div
      className="live"
      data-mode={mode}
      data-expanded={pill && expanded ? '' : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <header className="live-header">
        <h1 className="visually-hidden">Provisional Transcript</h1>
        {meetingId && <span className="live-dot" aria-hidden="true" />}
        {meetingId && startedAt && <ElapsedTime since={startedAt} />}
        {meetingId && <LiveRibbon segments={shown} colours={colours} />}
        {meetingId && (
          <button
            type="button"
            className="live-mark"
            aria-label="Mark moment"
            title={`Mark this moment in the User Notes${markShortcut ? ` (${markShortcut})` : ''}`}
            onClick={() => void mark(meetingId)}
          >
            <span
              className="live-mark-star"
              key={lastMark?.count ?? 0}
              data-marked={lastMark ? '' : undefined}
              aria-hidden="true"
            >
              ★
            </span>
            {!pill && <span aria-hidden="true">Mark</span>}
          </button>
        )}
        {meetingId && (
          <button
            type="button"
            className="live-stop"
            aria-label={stopping ? 'Stopping…' : 'Stop Meeting'}
            disabled={stopping}
            onClick={() => void stop(meetingId)}
          >
            {stopping ? '…' : 'Stop'}
          </button>
        )}
        <button
          type="button"
          className="live-mode"
          aria-label={pill ? 'Expand to full window' : 'Collapse to pill'}
          title={pill ? 'Expand to full window' : 'Collapse to pill'}
          onClick={() => void changeMode(pill ? 'full' : 'pill')}
        >
          {pill ? <WindowIcon /> : <PillIcon />}
        </button>
        <span role="status" aria-label="Last mark" className="visually-hidden">
          {lastMark ? `Marked ${formatTimestamp(lastMark.atMs)}` : ''}
        </span>
      </header>
      {stopError && <p className="error">Could not stop: {stopError}</p>}
      {markError && <p className="error">Could not mark: {markError}</p>}
      {meetingId === null ? (
        <p className="empty">No Meeting is being recorded.</p>
      ) : (
        !pill && (
          <div className="live-scroller" onScroll={scrolled}>
            {meetingId && shown.length === 0 && <p className="empty">Listening…</p>}
            <ol className="live-segments" aria-label="Provisional Transcript">
              {shown.map((segment, index) => (
                <li
                  key={segment.id}
                  className="live-segment"
                  data-speaker-colour={colours.get(segment.speaker ?? '')}
                  ref={index === shown.length - 1 ? latest : undefined}
                >
                  <span className="segment-speaker">{segment.speaker}</span>
                  <span className="segment-time">{formatTimestamp(segment.startMs)}</span>
                  <span className="segment-text">{segment.text}</span>
                </li>
              ))}
            </ol>
          </div>
        )
      )}
      {meetingId && (
        <section
          className="live-notes"
          aria-labelledby="live-notes-heading"
          hidden={notesHidden}
          onFocus={() => setInNotes(true)}
          onBlur={() => setInNotes(false)}
        >
          <h2 id="live-notes-heading">User Notes</h2>
          <UserNotesField
            key={meetingId}
            ref={notesField}
            meetingId={meetingId}
            savedNotes={savedNotes}
            rows={3}
          />
        </section>
      )}
      {!pill && (
        <footer className="live-footer">
          The Final Transcript replaces it once the Meeting stops.
        </footer>
      )}
    </div>
  )
}
