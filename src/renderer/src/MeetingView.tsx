import { useEffect, useRef, useState } from 'react'
import type {
  ActionItem,
  CopyablePart,
  Folder,
  Meeting,
  MeetingDetail,
  SearchMatch,
  Segment,
  Speaker,
  Summary,
  SummaryItem
} from '../../engine/types'
import {
  contextCopiedText,
  errorText,
  formatDate,
  formatDuration,
  formatTimestamp,
  providerLabel,
  stageLabel,
  UNTITLED
} from './format'
import { FolderPicker } from './Folders'
import {
  coloursOfTranscript,
  speakerColourOf,
  speakerShown,
  type SpeakerColours
} from './speaker-colours'
import { UserNotesField } from './UserNotesField'

/**
 * A request to scroll to where a search hit matched: its Segment (highlighted) or the User Notes;
 * a title hit scrolls nowhere. A new object on every click, so repeats scroll again.
 */
export type Highlight = SearchMatch

export function StageBadge({ meeting }: { meeting: Meeting }): React.JSX.Element {
  return <span className={`stage stage-${meeting.stage}`}>{stageLabel[meeting.stage]}</span>
}

/** A Meeting's detail: title, stage, Summary with evidence links, User Notes and Final Transcript. */
export function MeetingView({
  meeting,
  folders,
  onMove,
  highlight,
  onChanged,
  onDelete
}: {
  meeting: MeetingDetail
  /** The Folders the Meeting can be moved to. */
  folders: Folder[]
  /** Moves the Meeting to a Folder, or to none for null; rejects when the engine refuses. */
  onMove(folderId: string | null): Promise<void>
  /** Where a search result pointed to. */
  highlight: Highlight | null
  /** Called after the User changed the Meeting (its title or a Speaker's name), to load it again. */
  onChanged: () => Promise<void>
  onDelete(): Promise<void>
}): React.JSX.Element {
  const api = window.meetingCopilot
  const searchHit = useRef<HTMLLIElement>(null)
  const userNotes = useRef<HTMLElement>(null)
  const highlightedSegmentId = highlight?.source === 'segment' ? highlight.segmentId : null

  useEffect(() => {
    const target = highlight?.source === 'user-notes' ? userNotes : searchHit
    target.current?.scrollIntoView({ block: 'center' })
  }, [highlight, meeting.id])

  // The Summary item whose evidence is highlighted, by position in the Summary that was shown
  // when it was clicked: a refresh brings new objects, and a new Summary clears the highlight.
  const [selection, setSelection] = useState<{ summaryCreatedAt: string; key: ItemKey } | null>(
    null
  )
  const [summaryError, setSummaryError] = useState<string | null>(null)
  // A Summary written before a Speaker rename or a User Notes edit doesn't reflect it until it is
  // regenerated. Remembered by the Summary's creation time, so a new Summary clears it.
  const [staleness, setStaleness] = useState<
    ({ summaryCreatedAt: string } & Omit<SummaryStaleness, 'transcript'>) | null
  >(null)
  const changedHere =
    meeting.summary !== null && staleness?.summaryCreatedAt === meeting.summary.createdAt
      ? staleness
      : null
  // The engine marks a Summary stale when the Meeting was transcribed again after it.
  const summaryStaleness: SummaryStaleness | null =
    meeting.summary && (meeting.summary.stale || changedHere)
      ? {
          transcript: meeting.summary.stale,
          speakers: changedHere?.speakers ?? false,
          notes: changedHere?.notes ?? false
        }
      : null
  const selectedKey =
    selection && selection.summaryCreatedAt === meeting.summary?.createdAt ? selection.key : null
  const selectedItem = meeting.summary && selectedKey ? itemAt(meeting.summary, selectedKey) : null
  const evidence = new Set(selectedItem?.evidenceSegmentIds)
  const colours = coloursOfTranscript(meeting.finalTranscript)

  function toggleEvidence(key: ItemKey, item: SummaryItem): void {
    if (key === selectedKey) {
      setSelection(null)
      return
    }
    setSelection({ summaryCreatedAt: meeting.summary!.createdAt, key })
    const first = document.getElementById(segmentElementId(item.evidenceSegmentIds[0]))
    first?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  /** Marks the Summary shown as not reflecting a change the User made since it was generated. */
  function markSummaryStale(change: 'speakers' | 'notes'): void {
    const summaryCreatedAt = meeting.summary?.createdAt
    if (!summaryCreatedAt) return
    setStaleness((stale) => {
      const same = stale?.summaryCreatedAt === summaryCreatedAt
      return {
        summaryCreatedAt,
        speakers: same && stale.speakers,
        notes: same && stale.notes,
        [change]: true
      }
    })
  }

  async function speakerRenamed(): Promise<void> {
    markSummaryStale('speakers')
    await onChanged()
  }

  async function generateSummary(): Promise<void> {
    setSummaryError(null)
    setStaleness(null)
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
          <TitleEditor meeting={meeting} onSaved={onChanged} />
          <DeleteMeeting onDelete={onDelete} />
        </div>
        <FolderPicker folder={meeting.folder} folders={folders} onMove={onMove} />
        <p className="meeting-meta">
          {formatDate(meeting.createdAt)} · {formatDuration(meeting.durationMs)} ·{' '}
          {meeting.source === 'imported' ? 'Imported' : 'Recorded'} <StageBadge meeting={meeting} />
          {meeting.audioKeptAt && <span className="audio-kept">Audio kept on this Mac</span>}
        </p>
        {meeting.stage === 'ready' && <ExportActions meeting={meeting} />}
        {/* Only a recorded Meeting's audio is ever kept. */}
        {meeting.stage === 'ready' && meeting.audioKeptAt && <Retranscribe meeting={meeting} />}
      </header>

      {meeting.stage === 'ready' && meeting.failureReason && (
        <p className="error">
          {meeting.failureReason.replace(/\.$/, '')}. The Final Transcript you see is the previous
          one.
        </p>
      )}

      {meeting.stage === 'failed' && (
        <div className="meeting-problem">
          <p className="error">This Meeting failed: {meeting.failureReason ?? 'unknown reason'}</p>
          {/* A recorded Meeting keeps its audio when its Final Transcript fails. */}
          {meeting.source === 'live' && <FinishMeeting meeting={meeting} label="Try again" />}
        </div>
      )}
      {meeting.stage === 'interrupted' && (
        <div className="meeting-problem">
          <p className="error">
            Interrupted: {meeting.failureReason}. Finish it from the audio saved so far, or delete
            it.
          </p>
          <FinishMeeting meeting={meeting} label="Finish Meeting" />
        </div>
      )}
      {meeting.stage === 'recording' && (
        <p className="empty">Recording… The Final Transcript comes after the Meeting stops.</p>
      )}
      {meeting.stage === 'transcribing' && <p className="empty">Producing the Final Transcript…</p>}
      {meeting.stage === 'separating-speakers' && <p className="empty">Telling Speakers apart…</p>}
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

      {meeting.stage === 'ready' && summaryStaleness && (
        <div className="summary-notice">
          <p>Regenerate the Summary to use {missingFromSummary(summaryStaleness)}.</p>
          <button type="button" onClick={generateSummary}>
            Regenerate Summary
          </button>
        </div>
      )}
      {!meeting.summaryFailureReason && summaryError && <p className="error">{summaryError}</p>}

      {meeting.summary && (
        <SummaryView
          summary={meeting.summary}
          transcript={meeting.finalTranscript}
          colours={colours}
          selectedKey={selectedKey}
          onSelect={toggleEvidence}
        />
      )}

      {meeting.speakers.length > 0 && (
        <SpeakersView
          meetingId={meeting.id}
          speakers={meeting.speakers}
          colours={colours}
          onRenamed={speakerRenamed}
        />
      )}

      <section aria-labelledby="user-notes-heading" ref={userNotes}>
        <h3 id="user-notes-heading">User Notes</h3>
        {meeting.stage === 'recording' ? (
          // One editor per Meeting at a time: the floating window's, until the Meeting stops.
          <p className="empty">
            Type them in the Provisional Transcript window while the Meeting records.
          </p>
        ) : (
          <UserNotesField
            key={meeting.id}
            meetingId={meeting.id}
            savedNotes={meeting.userNotes}
            onSaved={() => markSummaryStale('notes')}
          />
        )}
      </section>

      {meeting.finalTranscript.length > 0 && (
        <section>
          <h3>Final Transcript</h3>
          <ol className="transcript">
            {meeting.finalTranscript.map((segment) => {
              const isSearchHit = segment.id === highlightedSegmentId
              return (
                <li
                  key={segment.id}
                  id={segmentElementId(segment.id)}
                  ref={isSearchHit ? searchHit : undefined}
                  className={isSearchHit ? 'segment highlighted' : 'segment'}
                  data-speaker-colour={colours.get(segment.speaker ?? '')}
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

const segmentElementId = (id: number): string => `segment-${id}`

/** What changed since the Summary shown was generated, which it doesn't reflect yet. */
interface SummaryStaleness {
  /** The Meeting was transcribed again. */
  transcript: boolean
  speakers: boolean
  notes: boolean
}

/** What a stale Summary lacks, e.g. "the new Speaker names and your User Notes". */
const missingFromSummary = ({ transcript, speakers, notes }: SummaryStaleness): string =>
  [
    transcript && 'the new Final Transcript',
    speakers && 'the new Speaker names',
    notes && 'your User Notes'
  ]
    .filter(Boolean)
    .join(' and ')

type SummaryListName = 'decisions' | 'actionItems' | 'openQuestions'
/** Where an item sits in its Summary, e.g. "actionItems:1". */
type ItemKey = `${SummaryListName}:${number}`

const itemAt = (summary: Summary, key: ItemKey): SummaryItem | null => {
  const [list, index] = key.split(':') as [SummaryListName, string]
  return summary[list][Number(index)] ?? null
}

function TitleEditor({
  meeting,
  onSaved
}: {
  meeting: Meeting
  onSaved: () => Promise<void>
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
      await api.renameMeeting(meeting.id, draft)
      cancel()
      await onSaved()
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

/** The voices told apart in the Meeting, each renamable for this Meeting. */
function SpeakersView({
  meetingId,
  speakers,
  colours,
  onRenamed
}: {
  meetingId: string
  speakers: Speaker[]
  /** The colours of the Meeting's Speakers, as its transcript shows them. */
  colours: SpeakerColours
  onRenamed: () => Promise<void>
}): React.JSX.Element {
  return (
    <section aria-labelledby="speakers-heading" className="speakers">
      <h3 id="speakers-heading">Speakers</h3>
      <ul>
        {speakers.map((speaker) => (
          <li key={speaker.label}>
            <span
              className="speaker-dot"
              aria-hidden="true"
              data-speaker-colour={speakerColourOf(colours, speaker.name)}
            />
            <SpeakerEditor meetingId={meetingId} speaker={speaker} onRenamed={onRenamed} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function SpeakerEditor({
  meetingId,
  speaker,
  onRenamed
}: {
  meetingId: string
  speaker: Speaker
  onRenamed: () => Promise<void>
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function cancel(): void {
    setDraft(null)
    setError(null)
  }

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    try {
      await api.renameSpeaker(meetingId, speaker.label, draft ?? '')
      cancel()
      await onRenamed()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  if (draft === null) {
    return (
      <div className="speaker-row">
        <span className="segment-speaker">{speaker.name}</span>
        {speaker.name !== speaker.label && <span className="speaker-label">{speaker.label}</span>}
        <button
          type="button"
          className="link-button"
          aria-label={`Rename ${speaker.name}`}
          onClick={() => setDraft(speaker.name)}
        >
          Rename
        </button>
      </div>
    )
  }
  return (
    <form className="speaker-row" onSubmit={save}>
      <input
        aria-label={`Name for ${speaker.label}`}
        className="speaker-input"
        value={draft}
        placeholder={speaker.label}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && cancel()}
      />
      <button type="submit">Save</button>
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
  colours,
  selectedKey,
  onSelect
}: {
  summary: Summary
  transcript: Segment[]
  /** The colours of the Meeting's Speakers, for the owner chips. */
  colours: SpeakerColours
  selectedKey: ItemKey | null
  onSelect: (key: ItemKey, item: SummaryItem) => void
}): React.JSX.Element {
  const startOf = new Map(transcript.map((s) => [s.id, s.startMs]))
  const when = (item: SummaryItem): string =>
    item.evidenceSegmentIds
      .flatMap((id) => (startOf.has(id) ? [formatTimestamp(startOf.get(id)!)] : []))
      .join(', ')

  const itemButton = (
    key: ItemKey,
    item: SummaryItem,
    details?: React.ReactNode
  ): React.JSX.Element => (
    <button
      type="button"
      className="summary-item"
      aria-pressed={key === selectedKey}
      onClick={() => onSelect(key, item)}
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
      <SummaryList
        title="Decisions"
        name="decisions"
        items={summary.decisions}
        empty="No Decisions were made."
      >
        {(key, item) => itemButton(key, item)}
      </SummaryList>
      <SummaryList
        title="Action Items"
        name="actionItems"
        items={summary.actionItems}
        empty="No Action Items were taken on."
      >
        {(key, item: ActionItem) =>
          itemButton(
            key,
            item,
            <>
              {item.owner && (
                <span className="owner" data-speaker-colour={speakerColourOf(colours, item.owner)}>
                  {speakerShown(item.owner, transcript)}
                </span>
              )}
              {item.dueDate && <span>Due {item.dueDate}</span>}
            </>
          )
        }
      </SummaryList>
      <SummaryList
        title="Open Questions"
        name="openQuestions"
        items={summary.openQuestions}
        empty="No Open Questions were left."
      >
        {(key, item) => itemButton(key, item)}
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
  name,
  items,
  empty,
  children
}: {
  title: string
  name: SummaryListName
  items: T[]
  empty: string
  children: (key: ItemKey, item: T) => React.JSX.Element
}): React.JSX.Element {
  const headingId = `summary-${name}`
  return (
    <section aria-labelledby={headingId} className="summary-list">
      <h4 id={headingId}>{title}</h4>
      {items.length === 0 ? (
        <p className="empty">{empty}</p>
      ) : (
        <ul>
          {items.map((item, index) => (
            <li key={index}>{children(`${name}:${index}`, item)}</li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * Export to a Markdown file, and copy the whole Meeting as context for an assistant, or its
 * Summary or Final Transcript alone, to the clipboard.
 */
function ExportActions({ meeting }: { meeting: MeetingDetail }): React.JSX.Element {
  const api = window.meetingCopilot
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null)

  async function run(action: () => Promise<string | null>, failure: string): Promise<void> {
    setNotice(null)
    try {
      const done = await action()
      if (done) setNotice({ text: done, failed: false })
    } catch (error) {
      setNotice({ text: `${failure}: ${errorText(error)}`, failed: true })
    }
  }

  const exportFile = (): Promise<void> =>
    run(async () => {
      const filePath = await api.exportMeeting(meeting.id)
      return filePath && `Exported to ${filePath}`
    }, 'Could not export')

  const copy = (part: CopyablePart, done: string): Promise<void> =>
    run(async () => {
      await api.copyMeetingText(meeting.id, part)
      return done
    }, 'Could not copy')

  const copyAsContext = (): Promise<void> =>
    run(
      async () => contextCopiedText(await api.copyMeetingsAsContext([meeting.id])),
      'Could not copy'
    )

  return (
    <div className="export-actions">
      <button type="button" onClick={exportFile}>
        Export…
      </button>
      <button type="button" onClick={copyAsContext}>
        Copy as context
      </button>
      {meeting.summary && (
        <button type="button" onClick={() => copy('summary', 'Summary copied')}>
          Copy Summary
        </button>
      )}
      {meeting.finalTranscript.length > 0 && (
        <button type="button" onClick={() => copy('transcript', 'Final Transcript copied')}>
          Copy Final Transcript
        </button>
      )}
      {notice && (
        <p role={notice.failed ? 'alert' : 'status'} className={notice.failed ? 'error' : 'notice'}>
          {notice.text}
        </p>
      )}
    </div>
  )
}

/** Finishes a recorded Meeting from its saved audio; the engine's stage events show the progress. */
function FinishMeeting({ meeting, label }: { meeting: Meeting; label: string }): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)

  async function finish(): Promise<void> {
    setError(null)
    try {
      await window.meetingCopilot.finishMeeting(meeting.id)
    } catch (failure) {
      setError(`Could not finish it: ${errorText(failure)}`)
    }
  }

  return (
    <>
      <button type="button" onClick={finish}>
        {label}
      </button>
      {error && <p className="error">{error}</p>}
    </>
  )
}

/**
 * "Transcribe again…" asks for confirmation, then has the engine transcribe the Meeting again
 * from its kept audio; the engine's stage events show the progress.
 */
function Retranscribe({ meeting }: { meeting: Meeting }): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function confirm(): Promise<void> {
    setError(null)
    setConfirming(false)
    try {
      await window.meetingCopilot.retranscribeMeeting(meeting.id)
    } catch (failure) {
      setError(`Could not transcribe it again: ${errorText(failure)}`)
    }
  }

  if (!confirming) {
    return (
      <div className="retranscribe">
        <button type="button" onClick={() => setConfirming(true)}>
          Transcribe again…
        </button>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    )
  }
  return (
    <div
      className="retranscribe confirm"
      role="alertdialog"
      aria-label="Transcribe this Meeting again?"
    >
      <p>
        Transcribe this Meeting again from its kept audio, with the current transcription model,
        Vocabulary and Speaker separation? Its Final Transcript is replaced; the names you gave
        Speakers stay with the Speakers still heard, and the Summary stays until you regenerate it.
      </p>
      <button type="button" onClick={confirm}>
        Transcribe again
      </button>
      <button type="button" onClick={() => setConfirming(false)}>
        Cancel
      </button>
    </div>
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
