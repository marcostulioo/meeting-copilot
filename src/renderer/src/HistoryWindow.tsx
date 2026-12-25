import { useCallback, useEffect, useRef, useState } from 'react'
import type { Meeting, MeetingDetail, SearchHit, SearchMatch } from '../../engine/types'
import { ContextCopyPanel } from './ContextCopyPanel'
import { InterruptedMeetings } from './InterruptedMeetings'
import { errorText, formatDate, formatDuration, formatTimestamp, UNTITLED } from './format'
import { MeetingView, StageBadge, type Highlight } from './MeetingView'

export function HistoryWindow(): React.JSX.Element {
  // Read on render rather than at import time, so tests can install a fake preload API.
  const api = window.meetingCopilot
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<MeetingDetail | undefined>()
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [exportFailure, setExportFailure] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  // "Copy as context…": while on, ready Meetings in the list get a checkbox.
  const [selecting, setSelecting] = useState(false)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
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
        setSearchError(errorText(error))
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

  // Meetings by ID, so an auto-export failure can name the Meeting it was about.
  const titles = useRef(new Map<string, string | null>())
  titles.current = new Map(meetings.map((m) => [m.id, m.title]))

  useEffect(
    () =>
      api.onEngineEvent((event) => {
        if (event.type === 'meeting-export-failed') {
          const title = titles.current.get(event.meetingId) ?? UNTITLED
          setExportFailure(`Auto-export of “${title}” failed: ${event.reason}`)
          return
        }
        if (event.type === 'meeting-exported') {
          setExportFailure(null)
          return
        }
        if (event.type === 'meeting-deleted') {
          forgetMeeting(event.meetingId)
          return
        }
        if (event.type === 'meeting-audio-deleted') {
          if (event.meetingId === selectedId) void api.getMeeting(selectedId).then(setDetail)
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
      setImportError(errorText(error))
    }
  }

  async function refreshSelected(): Promise<void> {
    await refreshList()
    void runSearch(currentQuery.current)
    if (selectedId) setDetail(await api.getMeeting(selectedId))
  }

  const readyMeetings = meetings.filter((m) => m.stage === 'ready')

  function toggle(meetingId: string): void {
    const next = new Set(ticked)
    if (!next.delete(meetingId)) next.add(meetingId)
    setTicked(next)
  }

  /** Shows a Meeting, scrolled to where a search hit matched (the top for a title or none). */
  function open(meetingId: string, match: SearchMatch | null): void {
    setSelectedId(meetingId)
    setHighlight(match && { ...match })
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <header className="sidebar-header">
          <div className="sidebar-title">
            <h1>Meetings</h1>
            <div className="sidebar-actions">
              <button type="button" onClick={importAudio}>
                Import audio…
              </button>
              {!selecting && (
                <button
                  type="button"
                  onClick={() => {
                    // Ticks must stay in view: search results have no checkboxes.
                    setQuery('')
                    setSelecting(true)
                  }}
                >
                  Copy as context…
                </button>
              )}
              <button type="button" onClick={() => void api.openSettings()}>
                Settings…
              </button>
            </div>
          </div>
          <input
            type="search"
            className="search"
            aria-label="Search Meetings"
            placeholder="Search titles and transcripts"
            disabled={selecting}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </header>
        {selecting && (
          <ContextCopyPanel
            meetings={readyMeetings}
            ticked={ticked}
            onTick={setTicked}
            onClose={() => {
              setSelecting(false)
              setTicked(new Set())
            }}
          />
        )}
        <InterruptedMeetings meetings={meetings.filter((m) => m.stage === 'interrupted')} />
        {importError && <p className="error">{importError}</p>}
        {exportFailure && <p className="error">{exportFailure}</p>}
        {searching && searchError && <p className="error">Search failed: {searchError}</p>}
        {searching ? (
          hits && <SearchResults query={query} hits={hits} onOpen={open} />
        ) : meetings.length === 0 ? (
          <p className="empty">No Meetings yet. Import an mp3, m4a or wav file to start.</p>
        ) : (
          <ul className="meeting-list">
            {meetings.map((meeting) => (
              <li key={meeting.id} className={selecting ? 'selectable' : undefined}>
                {selecting && meeting.stage === 'ready' && (
                  <input
                    type="checkbox"
                    aria-label={meeting.title ?? UNTITLED}
                    checked={ticked.has(meeting.id)}
                    onChange={() => toggle(meeting.id)}
                  />
                )}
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
            onChanged={refreshSelected}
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

/** Where a hit matched, as the result says it. */
function hitPlace(match: SearchMatch): string {
  switch (match.source) {
    case 'title':
      return 'in the title'
    case 'user-notes':
      return 'in the User Notes'
    case 'segment':
      return `at ${formatTimestamp(match.startMs)}`
  }
}

function SearchResults({
  query,
  hits,
  onOpen
}: {
  query: string
  hits: SearchHit[]
  onOpen(meetingId: string, match: SearchMatch): void
}): React.JSX.Element {
  if (hits.length === 0) return <p className="empty">No Meetings match “{query.trim()}”.</p>
  return (
    <ul className="meeting-list" aria-label="Search results">
      {hits.map((hit) => {
        const segmentId = hit.match.source === 'segment' ? hit.match.segmentId : null
        return (
          <li key={`${hit.meetingId}:${hit.match.source}:${segmentId ?? ''}`}>
            <button
              type="button"
              className="meeting-item"
              onClick={() => onOpen(hit.meetingId, hit.match)}
            >
              <span className="meeting-title">{hit.meetingTitle ?? UNTITLED}</span>
              <span className="meeting-meta">
                {formatDate(hit.meetingCreatedAt)} · {hitPlace(hit.match)}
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
