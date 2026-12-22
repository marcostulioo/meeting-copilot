import { useEffect, useRef, useState } from 'react'
import type {
  ActionItem,
  Meeting,
  MeetingDetail,
  Segment,
  Summary,
  SummaryItem
} from '../../engine/types'
import {
  formatDate,
  formatDuration,
  formatTimestamp,
  providerLabel,
  stageLabel,
  UNTITLED
} from './format'

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** A request to scroll to and highlight a Segment; a new object on every click, so repeats scroll again. */
export interface Highlight {
  segmentId: number
}

export function StageBadge({ meeting }: { meeting: Meeting }): React.JSX.Element {
  return <span className={`stage stage-${meeting.stage}`}>{stageLabel[meeting.stage]}</span>
}

/** A Meeting's detail: title, stage, Summary with evidence links and Final Transcript. */
export function MeetingView({
  meeting,
  highlight,
  onTitleChanged,
  onDelete
}: {
  meeting: MeetingDetail
  /** The Segment a search result pointed to. */
  highlight: Highlight | null
  onTitleChanged: () => void
  onDelete(): Promise<void>
}): React.JSX.Element {
  const api = window.meetingCopilot
  const searchHit = useRef<HTMLLIElement>(null)

  useEffect(() => {
    searchHit.current?.scrollIntoView({ block: 'center' })
  }, [highlight, meeting.id])

  // The Summary item whose evidence is highlighted in the transcript.
  const [selectedItem, setSelectedItem] = useState<SummaryItem | null>(null)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const evidence = new Set(selectedItem?.evidenceSegmentIds)

  function toggleEvidence(item: SummaryItem): void {
    if (item === selectedItem) {
      setSelectedItem(null)
      return
    }
    setSelectedItem(item)
    const first = document.getElementById(segmentElementId(item.evidenceSegmentIds[0]))
    first?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  async function generateSummary(): Promise<void> {
    setSummaryError(null)
    try {
      await api.regenerateSummary(meeting.id)
    } catch (error) {
      setSummaryError(errorText(error))
    }
  }

  return (
    <article>
      <header className="detail-header">
        <div className="detail-title">
          <TitleEditor meeting={meeting} onSaved={onTitleChanged} />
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
      {meeting.stage === 'summarizing' && <p className="empty">Generating the Summary…</p>}

      {meeting.stage === 'ready' && meeting.summaryFailureReason && (
        <div className="summary-failed">
          <p role="alert" className="error">
            Summary failed: {meeting.summaryFailureReason}
          </p>
          <button type="button" onClick={generateSummary}>
            Generate Summary
          </button>
          {summaryError && <p className="error">{summaryError}</p>}
        </div>
      )}

      {meeting.summary && (
        <SummaryView
          summary={meeting.summary}
          transcript={meeting.finalTranscript}
          selectedItem={selectedItem}
          onSelect={toggleEvidence}
        />
      )}

      {meeting.finalTranscript.length > 0 && (
        <section>
          <h3>Final Transcript</h3>
          <ol className="transcript">
            {meeting.finalTranscript.map((segment) => {
              const isSearchHit = segment.id === highlight?.segmentId
              return (
                <li
                  key={segment.id}
                  id={segmentElementId(segment.id)}
                  ref={isSearchHit ? searchHit : undefined}
                  className={isSearchHit ? 'segment highlighted' : 'segment'}
                  aria-current={isSearchHit || evidence.has(segment.id) ? 'true' : undefined}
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

const segmentElementId = (id: number | undefined): string => `segment-${id}`

function TitleEditor({
  meeting,
  onSaved
}: {
  meeting: Meeting
  onSaved: () => void
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function cancel(): void {
    setDraft(null)
    setError(null)
  }

  async function save(event?: React.FormEvent): Promise<void> {
    event?.preventDefault()
    if (draft === null) return
    try {
      await api.editTitle(meeting.id, draft)
      cancel()
      onSaved()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  if (draft === null) {
    return (
      <div className="title-row">
        <h2>{meeting.title ?? UNTITLED}</h2>
        <button type="button" className="link-button" onClick={() => setDraft(meeting.title ?? '')}>
          Edit title
        </button>
      </div>
    )
  }
  return (
    <form className="title-row" onSubmit={save}>
      <input
        aria-label="Title"
        className="title-input"
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && cancel()}
      />
      <button type="submit" disabled={draft.trim() === ''}>
        Save
      </button>
      <button type="button" onClick={cancel}>
        Cancel
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  )
}

function SummaryView({
  summary,
  transcript,
  selectedItem,
  onSelect
}: {
  summary: Summary
  transcript: Segment[]
  selectedItem: SummaryItem | null
  onSelect: (item: SummaryItem) => void
}): React.JSX.Element {
  const startOf = new Map(transcript.map((s) => [s.id, s.startMs]))
  const when = (item: SummaryItem): string =>
    item.evidenceSegmentIds
      .flatMap((id) => (startOf.has(id) ? [formatTimestamp(startOf.get(id)!)] : []))
      .join(', ')

  const itemButton = (item: SummaryItem, details?: React.ReactNode): React.JSX.Element => (
    <button
      type="button"
      className="summary-item"
      aria-pressed={item === selectedItem}
      onClick={() => onSelect(item)}
    >
      <span className="summary-item-text">{item.text}</span>
      <span className="summary-item-meta">
        {details}
        <time>{when(item)}</time>
      </span>
    </button>
  )

  return (
    <section className="summary">
      <h3>Summary</h3>
      <SummaryList title="Decisions" items={summary.decisions} empty="No Decisions were made.">
        {(item) => itemButton(item)}
      </SummaryList>
      <SummaryList
        title="Action Items"
        items={summary.actionItems}
        empty="No Action Items were taken on."
      >
        {(item: ActionItem) =>
          itemButton(
            item,
            <>
              {item.owner && <span className="owner">{item.owner}</span>}
              {item.dueDate && <span>Due {item.dueDate}</span>}
            </>
          )
        }
      </SummaryList>
      <SummaryList
        title="Open Questions"
        items={summary.openQuestions}
        empty="No Open Questions were left."
      >
        {(item) => itemButton(item)}
      </SummaryList>
      <p className="meeting-meta">
        Generated by {summary.model} via {providerLabel[summary.provider]} ·{' '}
        {formatDate(summary.createdAt)}
      </p>
    </section>
  )
}

function SummaryList<T extends SummaryItem>({
  title,
  items,
  empty,
  children
}: {
  title: string
  items: T[]
  empty: string
  children: (item: T) => React.JSX.Element
}): React.JSX.Element {
  const headingId = `summary-${title.toLowerCase().replace(/\s+/g, '-')}`
  return (
    <section aria-labelledby={headingId} className="summary-list">
      <h4 id={headingId}>{title}</h4>
      {items.length === 0 ? (
        <p className="empty">{empty}</p>
      ) : (
        <ul>
          {items.map((item, index) => (
            <li key={index}>{children(item)}</li>
          ))}
        </ul>
      )}
    </section>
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
      setError(errorText(failure))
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
