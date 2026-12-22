import { useCallback, useEffect, useRef, useState } from 'react'
import type { Meeting, MeetingDetail, SearchHit } from '../../engine/types'
import { formatDate, formatDuration, formatTimestamp, stageLabel, UNTITLED } from './format'

/** A request to scroll to and highlight a Segment; a new object on every click, so repeats scroll again. */
interface Highlight {
  segmentId: number
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function HistoryWindow(): React.JSX.Element {
  // Read on render rather than at import time, so tests can install a fake preload API.
  const api = window.meetingCopilot
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<MeetingDetail | undefined>()
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const latestSearch = useRef(0)
  // Engine events re-run the current search; a ref keeps the subscription stable while typing.
  const currentQuery = useRef(query)
  currentQuery.current = query
  const searching = query.trim() !== ''

  const refreshList = useCallback(async () => setMeetings(await api.listMeetings()), [api])

  const runSearch = useCallback(
    async (text: string) => {
      // Answers can arrive out of order while the User types; only the latest one counts.
      const search = ++latestSearch.current
      setSearchError(null)
      if (text.trim() === '') {
        setHits(null)
        return
      }
      try {
        const found = await api.searchMeetings(text)
        if (search === latestSearch.current) setHits(found)
      } catch (error) {
        if (search !== latestSearch.current) return
        setHits(null)
        setSearchError(errorMessage(error))
      }
    },
    [api]
  )

  useEffect(() => {
    void refreshList()
  }, [refreshList])

  useEffect(() => {
    void runSearch(query)
  }, [query, runSearch])

  useEffect(() => {
    if (!selectedId) {
      setDetail(undefined)
      return
    }
    let current = true
    void api.getMeeting(selectedId).then((meeting) => current && setDetail(meeting))
    return () => {
      current = false
    }
  }, [api, selectedId])

  const forgetMeeting = useCallback(
    (meetingId: string) => {
      if (meetingId === selectedId) {
        setSelectedId(null)
        setHighlight(null)
      }
      void refreshList()
      void runSearch(currentQuery.current)
    },
    [refreshList, runSearch, selectedId]
  )

  useEffect(
    () =>
      api.onEngineEvent((event) => {
        if (event.type === 'meeting-deleted') {
          forgetMeeting(event.meetingId)
          return
        }
        if (event.type !== 'meeting-stage-changed') return
        void refreshList()
        void runSearch(currentQuery.current)
        if (event.meetingId === selectedId) void api.getMeeting(selectedId).then(setDetail)
      }),
    [api, forgetMeeting, refreshList, runSearch, selectedId]
  )

  async function importAudio(): Promise<void> {
    setImportError(null)
    try {
      const { imported, failed } = await api.importAudioFiles()
      if (imported.length > 0) open(imported[0].id, null)
      if (failed.length > 0) setImportError(failed.map((f) => f.reason).join('\n'))
      await refreshList()
    } catch (error) {
      setImportError(errorMessage(error))
    }
  }

  function open(meetingId: string, segmentId: number | null): void {
    setSelectedId(meetingId)
    setHighlight(segmentId === null ? null : { segmentId })
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <header className="sidebar-header">
          <div className="sidebar-title">
            <h1>Meetings</h1>
            <button type="button" onClick={importAudio}>
              Import audio…
            </button>
          </div>
          <input
            type="search"
            className="search"
            aria-label="Search Meetings"
            placeholder="Search titles and transcripts"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </header>
        {importError && <p className="error">{importError}</p>}
        {searching && searchError && <p className="error">Search failed: {searchError}</p>}
        {searching ? (
          hits && <SearchResults query={query} hits={hits} onOpen={open} />
        ) : meetings.length === 0 ? (
          <p className="empty">No Meetings yet. Import an mp3, m4a or wav file to start.</p>
        ) : (
          <ul className="meeting-list">
            {meetings.map((meeting) => (
              <li key={meeting.id}>
                <button
                  type="button"
                  className={meeting.id === selectedId ? 'meeting-item selected' : 'meeting-item'}
                  onClick={() => open(meeting.id, null)}
                >
                  <span className="meeting-title">{meeting.title ?? UNTITLED}</span>
                  <span className="meeting-meta">
                    {formatDate(meeting.createdAt)} · {formatDuration(meeting.durationMs)}
                  </span>
                  <StageBadge meeting={meeting} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>
      <main className="detail">
        {detail ? (
          <MeetingView
            key={detail.id}
            meeting={detail}
            highlight={highlight}
            // The engine's "meeting-deleted" event updates the list and closes the Meeting.
            onDelete={() => api.deleteMeeting(detail.id)}
          />
        ) : (
          <p className="empty">Select a Meeting to see its transcript.</p>
        )}
      </main>
    </div>
  )
}

function SearchResults({
  query,
  hits,
  onOpen
}: {
  query: string
  hits: SearchHit[]
  onOpen(meetingId: string, segmentId: number | null): void
}): React.JSX.Element {
  if (hits.length === 0) return <p className="empty">No Meetings match “{query.trim()}”.</p>
  return (
    <ul className="meeting-list" aria-label="Search results">
      {hits.map((hit) => {
        const segmentId = hit.match.source === 'segment' ? hit.match.segmentId : null
        return (
          <li key={`${hit.meetingId}:${segmentId ?? 'title'}`}>
            <button
              type="button"
              className="meeting-item"
              onClick={() => onOpen(hit.meetingId, segmentId)}
            >
              <span className="meeting-title">{hit.meetingTitle ?? UNTITLED}</span>
              <span className="meeting-meta">
                {formatDate(hit.meetingCreatedAt)} ·{' '}
                {hit.match.source === 'segment'
                  ? `at ${formatTimestamp(hit.match.startMs)}`
                  : 'in the title'}
              </span>
              <span className="excerpt">
                {hit.excerpt.map((part, index) =>
                  part.matched ? <mark key={index}>{part.text}</mark> : part.text
                )}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function StageBadge({ meeting }: { meeting: Meeting }): React.JSX.Element {
  return <span className={`stage stage-${meeting.stage}`}>{stageLabel[meeting.stage]}</span>
}

function MeetingView({
  meeting,
  highlight,
  onDelete
}: {
  meeting: MeetingDetail
  highlight: Highlight | null
  onDelete(): Promise<void>
}): React.JSX.Element {
  const highlighted = useRef<HTMLLIElement>(null)

  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: 'center' })
  }, [highlight, meeting.id])

  return (
    <article>
      <header className="detail-header">
        <div className="detail-title">
          <h2>{meeting.title ?? UNTITLED}</h2>
          <DeleteMeeting onDelete={onDelete} />
        </div>
        <p className="meeting-meta">
          {formatDate(meeting.createdAt)} · {formatDuration(meeting.durationMs)} ·{' '}
          {meeting.source === 'imported' ? 'Imported' : 'Recorded'} <StageBadge meeting={meeting} />
        </p>
      </header>

      {meeting.stage === 'failed' && (
        <p className="error">This Meeting failed: {meeting.failureReason ?? 'unknown reason'}</p>
      )}
      {meeting.stage === 'transcribing' && <p className="empty">Producing the Final Transcript…</p>}

      {meeting.finalTranscript.length > 0 && (
        <section>
          <h3>Final Transcript</h3>
          <ol className="transcript">
            {meeting.finalTranscript.map((segment) => {
              const isHighlighted = segment.id === highlight?.segmentId
              return (
                <li
                  key={segment.id}
                  ref={isHighlighted ? highlighted : undefined}
                  className={isHighlighted ? 'segment highlighted' : 'segment'}
                  aria-current={isHighlighted ? 'true' : undefined}
                >
                  <time className="segment-time">{formatTimestamp(segment.startMs)}</time>
                  <div>
                    {segment.speaker && <span className="segment-speaker">{segment.speaker}</span>}
                    <p className="segment-text">{segment.text}</p>
                  </div>
                </li>
              )
            })}
          </ol>
        </section>
      )}
      {meeting.stage === 'ready' && meeting.finalTranscript.length === 0 && (
        <p className="empty">No speech was found in this audio.</p>
      )}
    </article>
  )
}

/** "Delete…" asks for confirmation before deleting the Meeting for good. */
function DeleteMeeting({ onDelete }: { onDelete(): Promise<void> }): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm(): Promise<void> {
    setError(null)
    try {
      await onDelete()
    } catch (failure) {
      setError(errorMessage(failure))
      setConfirming(false)
    }
  }

  if (!confirming) {
    return (
      <div className="delete-meeting">
        <button type="button" className="danger" onClick={() => setConfirming(true)}>
          Delete…
        </button>
        {error && <p className="error">Could not delete this Meeting: {error}</p>}
      </div>
    )
  }
  return (
    <div className="delete-meeting confirm" role="alertdialog" aria-label="Delete this Meeting?">
      <p>
        Delete this Meeting, its transcript and everything produced from it? This cannot be undone.
      </p>
      <button type="button" className="danger" onClick={confirm}>
        Delete Meeting
      </button>
      <button type="button" onClick={() => setConfirming(false)}>
        Cancel
      </button>
    </div>
  )
}
