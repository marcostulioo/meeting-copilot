import { useCallback, useEffect, useState } from 'react'
import type { Meeting, MeetingDetail } from '../../engine/types'
import { formatDate, formatDuration, formatTimestamp, stageLabel, UNTITLED } from './format'

export function HistoryWindow(): React.JSX.Element {
  // Read on render rather than at import time, so tests can install a fake preload API.
  const api = window.meetingCopilot
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<MeetingDetail | undefined>()
  const [importError, setImportError] = useState<string | null>(null)

  const refreshList = useCallback(async () => setMeetings(await api.listMeetings()), [api])

  useEffect(() => {
    void refreshList()
  }, [refreshList])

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

  useEffect(
    () =>
      api.onEngineEvent((event) => {
        if (event.type !== 'meeting-stage-changed') return
        void refreshList()
        if (event.meetingId === selectedId) void api.getMeeting(selectedId).then(setDetail)
      }),
    [api, refreshList, selectedId]
  )

  async function importAudio(): Promise<void> {
    setImportError(null)
    try {
      const { imported, failed } = await api.importAudioFiles()
      if (imported.length > 0) setSelectedId(imported[0].id)
      if (failed.length > 0) setImportError(failed.map((f) => f.reason).join('\n'))
      await refreshList()
    } catch (error) {
      setImportError(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <header className="sidebar-header">
          <h1>Meetings</h1>
          <button type="button" onClick={importAudio}>
            Import audio…
          </button>
        </header>
        {importError && <p className="error">{importError}</p>}
        {meetings.length === 0 ? (
          <p className="empty">No Meetings yet. Import an mp3, m4a or wav file to start.</p>
        ) : (
          <ul className="meeting-list">
            {meetings.map((meeting) => (
              <li key={meeting.id}>
                <button
                  type="button"
                  className={meeting.id === selectedId ? 'meeting-item selected' : 'meeting-item'}
                  onClick={() => setSelectedId(meeting.id)}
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
        {detail ? <MeetingView meeting={detail} /> : <p className="empty">Select a Meeting to see its transcript.</p>}
      </main>
    </div>
  )
}

function StageBadge({ meeting }: { meeting: Meeting }): React.JSX.Element {
  return <span className={`stage stage-${meeting.stage}`}>{stageLabel[meeting.stage]}</span>
}

function MeetingView({ meeting }: { meeting: MeetingDetail }): React.JSX.Element {
  return (
    <article>
      <header className="detail-header">
        <h2>{meeting.title ?? UNTITLED}</h2>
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
            {meeting.finalTranscript.map((segment) => (
              <li key={segment.id} className="segment">
                <time className="segment-time">{formatTimestamp(segment.startMs)}</time>
                <div>
                  {segment.speaker && <span className="segment-speaker">{segment.speaker}</span>}
                  <p className="segment-text">{segment.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
      {meeting.stage === 'ready' && meeting.finalTranscript.length === 0 && (
        <p className="empty">No speech was found in this audio.</p>
      )}
    </article>
  )
}
