import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import type {
  CopyablePart,
  Folder,
  Meeting,
  MeetingDetail,
  SearchMatch,
  Segment,
  Speaker,
  Summary,
  SummaryItem,
  SummaryTemplateId
} from '../../engine/types'
import { meetingLink } from '../../engine/deep-link'
import type { ContextMenuItem } from '../../shared/ipc'
import { canPopover, reducedMotion } from './browser-support'
import {
  DETAIL_TABS,
  rememberedTab,
  rememberTab,
  tabAfterKey,
  tabLabel,
  type DetailTab
} from './detail-tabs'
import { citedSegments, segmentsAt, type JumpTarget } from './evidence-jump'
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
import { AskIcon, ChevronDownIcon, CopyIcon, ExportIcon, FolderIcon, MoreIcon } from './icons'
import { deleteMeeting, deleteMenuItem, folderChoice, folderMenu } from './meeting-actions'
import { MeetingRibbon } from './MeetingRibbon'
import {
  coloursOfTranscript,
  speakerColourOf,
  speakerShown,
  type SpeakerColours
} from './speaker-colours'
import { SummaryTemplatePicker, templateName, useTemplateChoices } from './SummaryTemplatePicker'
import { groupTurns } from './transcript-turns'
import { UserNotesField } from './UserNotesField'

export type { JumpTarget } from './evidence-jump'

/**
 * Where to open a Meeting: where a search hit matched (its Segment, highlighted, or the User
 * Notes; a title hit goes nowhere), or a moment of it (a deep link's `?t=`). A new object every
 * time, so opening the same place again jumps again.
 */
export type Highlight = SearchMatch | { source: 'time'; startMs: number }

export function StageBadge({ meeting }: { meeting: Meeting }): React.JSX.Element {
  return <span className={`stage stage-${meeting.stage}`}>{stageLabel[meeting.stage]}</span>
}

/**
 * What the window can ask of the Meeting shown: the app menu's View › Summary/Notes/Transcript
 * (Cmd+1…3) and File › Copy Meeting as Context (Shift+Cmd+C), and the command bar's commands.
 */
export interface MeetingViewHandle {
  /** Shows a tab; when the focus was in the panel being hidden, it moves to the new tab. */
  showTab(tab: DetailTab): void
  copyAsContext(): Promise<void>
  /** Puts the Meeting's meetingcopilot:// link on the clipboard. */
  copyLink(): Promise<void>
}

/** What a toolbar action last did, or why it failed. */
type Notice = { text: string; failed: boolean }

/**
 * A Meeting's detail: its actions in the window's toolbar row, then its title, metadata chips
 * (date, duration, Folder, Speakers) and three tabs: Summary, Notes and Transcript (Cmd+1…3).
 * Every claim of the Summary shows its evidence on hover and jumps to it in the Transcript.
 */
export function MeetingView({
  meeting,
  folders,
  onMove,
  highlight,
  onChanged,
  onAsk,
  onBack,
  ref
}: {
  meeting: MeetingDetail
  /** The Folders the Meeting can be moved to. */
  folders: Folder[]
  /** Moves the Meeting to a Folder, or to none for null; rejects when the engine refuses. */
  onMove(folderId: string | null): Promise<void>
  /** Where the Meeting was opened from (a search result, a Citation, a deep link). */
  highlight: Highlight | null
  /** Called after the User changed the Meeting (its title or a Speaker's name), to load it again. */
  onChanged: () => Promise<void>
  /** Opens the Ask pane. */
  onAsk(): void
  /** Set when the Meeting was opened from a Citation: goes back to the Questions. */
  onBack?: () => void
  ref?: React.Ref<MeetingViewHandle>
}): React.JSX.Element {
  const api = window.meetingCopilot
  const scroller = useRef<HTMLElement>(null)
  const tabBar = useRef<HTMLDivElement>(null)
  const tabButtons = useRef(new Map<DetailTab, HTMLButtonElement>())
  const notesPanel = useRef<HTMLDivElement>(null)
  const ids = useId()
  const tabId = (tab: DetailTab): string => `${ids}-tab-${tab}`
  const panelId = (tab: DetailTab): string => `${ids}-panel-${tab}`

  const [tab, setTab] = useState<DetailTab>(() => rememberedTab(window.sessionStorage))
  const [jumped, setJumped] = useState<{ segmentIds: number[]; serial: number } | null>(null)
  const jumps = useRef(0)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [renaming, setRenaming] = useState(false)

  const [summaryError, setSummaryError] = useState<string | null>(null)
  // A Summary written before a Speaker rename or a User Notes edit doesn't reflect it until it is
  // regenerated. Remembered by the Summary's creation time, so a new Summary clears it.
  const [staleness, setStaleness] = useState<
    ({ summaryCreatedAt: string } & Omit<SummaryStaleness, 'transcript' | 'template'>) | null
  >(null)
  const changedHere =
    meeting.summary !== null && staleness?.summaryCreatedAt === meeting.summary.createdAt
      ? staleness
      : null
  const templateChoices = useTemplateChoices()
  const [templateError, setTemplateError] = useState<string | null>(null)
  // The template the next Summary uses: the Meeting's own, else the default in Settings.
  const nextTemplate: SummaryTemplateId | null =
    meeting.summaryTemplate ?? templateChoices?.defaultTemplate ?? null
  // A template picked since the Summary was made, which it does not use yet.
  const pickedTemplate =
    meeting.summary &&
    meeting.summaryTemplate &&
    meeting.summaryTemplate !== meeting.summary.template
      ? meeting.summaryTemplate
      : null
  // The engine marks a Summary stale when the Meeting was transcribed again after it.
  const summaryStaleness: SummaryStaleness | null =
    meeting.summary && (meeting.summary.stale || changedHere || pickedTemplate)
      ? {
          transcript: meeting.summary.stale,
          speakers: changedHere?.speakers ?? false,
          notes: changedHere?.notes ?? false,
          template:
            pickedTemplate &&
            (templateChoices ? templateName(templateChoices, pickedTemplate) : pickedTemplate)
        }
      : null
  const colours = coloursOfTranscript(meeting.finalTranscript)
  const ready = meeting.stage === 'ready'
  // Generate after a failure, Regenerate when the Summary lacks something; none otherwise.
  const summaryAction = !ready
    ? null
    : meeting.summaryFailureReason
      ? 'Generate Summary'
      : summaryStaleness
        ? 'Regenerate Summary'
        : null
  // A ready Meeting with something to summarize can pick the template of its next Summary.
  const picker =
    ready && meeting.finalTranscript.length > 0 && templateChoices && nextTemplate
      ? { choices: templateChoices, value: nextTemplate }
      : null

  /** Shows a tab, remembered for this window; the new panel starts at its top. */
  const selectTab = useCallback((next: DetailTab) => {
    setTab(next)
    rememberTab(window.sessionStorage, next)
    const view = scroller.current
    const bar = tabBar.current
    if (view && bar && view.scrollTop > bar.offsetTop) view.scrollTop = bar.offsetTop
  }, [])

  // The Final Transcript the latest jump reads, so `jumpTo` stays one stable function.
  const transcript = useRef(meeting.finalTranscript)
  transcript.current = meeting.finalTranscript

  /**
   * Jumps to the evidence: shows the Transcript, highlights the Segments and scrolls to the
   * first one, which takes the focus. Summary timestamps and the Meeting ribbon's ticks call it;
   * deep links (ticket 47, through `highlight`) use it too. Does nothing when the transcript
   * has nothing there.
   */
  const jumpTo = useCallback(
    (target: JumpTarget) => {
      const segmentIds = segmentsAt(transcript.current, target)
      if (segmentIds.length === 0) return
      selectTab('transcript')
      setJumped({ segmentIds, serial: ++jumps.current })
    },
    [selectTab]
  )

  // After the Transcript is shown: bring the first highlighted Segment into view and focus it.
  useEffect(() => {
    if (!jumped) return
    const first = document.getElementById(segmentElementId(jumped.segmentIds[0]))
    first?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
    first?.focus({ preventScroll: true })
  }, [jumped])

  // Opened from a search result, a Citation or a deep link: go there.
  useEffect(() => {
    if (!highlight) return
    if (highlight.source === 'segment') jumpTo({ segmentIds: [highlight.segmentId] })
    else if (highlight.source === 'time') jumpTo({ atMs: highlight.startMs })
    else if (highlight.source === 'user-notes') {
      selectTab('notes')
      notesPanel.current?.scrollIntoView({ block: 'start' })
    }
  }, [highlight, jumpTo, selectTab])

  // Cmd+1, Cmd+2 and Cmd+3 are app menu items (View), so the window gets them as commands, not
  // keys, and they come here; so does the command bar. When the focus was in the panel being
  // hidden, it moves to the new tab instead of getting lost.
  useImperativeHandle(ref, () => ({
    showTab(next) {
      const focusInPanel = document.activeElement?.closest('[role="tabpanel"]')
      selectTab(next)
      if (focusInPanel) tabButtons.current.get(next)?.focus()
    },
    copyAsContext: () => (ready ? copyAsContext() : Promise.resolve()),
    copyLink
  }))

  function onTabKeyDown(event: React.KeyboardEvent): void {
    const next = tabAfterKey(tab, event.key)
    if (!next) return
    event.preventDefault()
    selectTab(next)
    tabButtons.current.get(next)?.focus()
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

  /** Keeps the template the User picked for the Meeting's next Summary. */
  async function pickTemplate(template: SummaryTemplateId): Promise<void> {
    setTemplateError(null)
    try {
      await api.setSummaryTemplate(meeting.id, template)
      await onChanged()
    } catch (error) {
      setTemplateError(errorText(error))
    }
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

  /** Runs a toolbar action and says what it did (nothing when it resolves null), or why not. */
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

  const copyLink = (): Promise<void> =>
    run(async () => {
      await navigator.clipboard.writeText(meetingLink(meeting.id))
      return 'Link copied'
    }, 'Could not copy the link')

  /** "Transcribe Again…": asks with a native sheet, then the engine's stage events show it. */
  const retranscribe = (): Promise<void> =>
    run(async () => {
      const confirmed = await api.confirm({
        message: 'Transcribe this Meeting again?',
        detail:
          'It is transcribed again from its kept audio, with the current transcription model, Vocabulary and Speaker separation. Its Final Transcript is replaced; the names you gave Speakers stay with the Speakers still heard, and the Summary stays until you regenerate it.',
        confirm: 'Transcribe Again'
      })
      if (confirmed) await api.retranscribeMeeting(meeting.id)
      return null
    }, 'Could not transcribe it again')

  async function showMoreMenu(): Promise<void> {
    const items: ContextMenuItem[] = [
      { id: 'copy-summary', label: 'Copy Summary', enabled: ready && meeting.summary !== null },
      {
        id: 'copy-transcript',
        label: 'Copy Final Transcript',
        enabled: ready && meeting.finalTranscript.length > 0
      },
      { type: 'separator' },
      { id: 'rename', label: 'Rename…' },
      // Only a recorded Meeting's audio is ever kept.
      ...(meeting.audioKeptAt
        ? [{ id: 'retranscribe', label: 'Transcribe Again…', enabled: ready }]
        : []),
      { type: 'separator' },
      deleteMenuItem(meeting.stage)
    ]
    const choice = await api.showContextMenu(items)
    if (choice === 'copy-summary') await copy('summary', 'Summary copied')
    else if (choice === 'copy-transcript') await copy('transcript', 'Final Transcript copied')
    else if (choice === 'rename') setRenaming(true)
    else if (choice === 'retranscribe') await retranscribe()
    else if (choice === 'delete') {
      setNotice(null)
      const outcome = await deleteMeeting(meeting)
      // Once it is gone the detail closes: only a failure is left to say.
      if (outcome?.failed) setNotice(outcome)
    }
  }

  return (
    <>
      <header className="toolbar detail-toolbar">
        {onBack && (
          <button
            type="button"
            className="toolbar-button"
            aria-label="Back to Questions"
            onClick={onBack}
          >
            ‹ Questions
          </button>
        )}
        <div className="toolbar-actions">
          <button type="button" className="toolbar-button" onClick={onAsk}>
            <AskIcon />
            Ask
          </button>
          <button
            type="button"
            className="toolbar-button icon-only"
            aria-label="Copy as context"
            title="Copy as context"
            disabled={!ready}
            onClick={copyAsContext}
          >
            <CopyIcon />
          </button>
          <button
            type="button"
            className="toolbar-button icon-only"
            aria-label="Export…"
            title="Export…"
            disabled={!ready}
            onClick={exportFile}
          >
            <ExportIcon />
          </button>
          <button
            type="button"
            className="toolbar-button icon-only"
            aria-label="More"
            title="More"
            aria-haspopup="menu"
            onClick={() => void showMoreMenu()}
          >
            <MoreIcon />
          </button>
        </div>
      </header>
      <main className="detail" ref={scroller}>
        <article>
          <header className="detail-header">
            {renaming ? (
              <TitleForm meeting={meeting} onSaved={onChanged} onClose={() => setRenaming(false)} />
            ) : (
              <h2 className="detail-title" onDoubleClick={() => setRenaming(true)}>
                {meeting.title ?? UNTITLED}
              </h2>
            )}
            <div className="detail-meta">
              <time dateTime={meeting.createdAt}>{formatDate(meeting.createdAt)}</time>
              <span aria-hidden="true">·</span>
              <span>{formatDuration(meeting.durationMs)}</span>
              <span aria-hidden="true">·</span>
              <span>{meeting.source === 'imported' ? 'Imported' : 'Recorded'}</span>
              {!ready && <StageBadge meeting={meeting} />}
              {meeting.audioKeptAt && <span className="audio-kept">Audio kept on this Mac</span>}
              <FolderChip folder={meeting.folder} folders={folders} onMove={onMove} />
            </div>
            {meeting.speakers.length > 0 && (
              <SpeakerChips
                meetingId={meeting.id}
                speakers={meeting.speakers}
                colours={colours}
                onRenamed={speakerRenamed}
              />
            )}
            {notice && (
              <p
                role={notice.failed ? 'alert' : 'status'}
                className={notice.failed ? 'error detail-notice' : 'notice detail-notice'}
              >
                {notice.text}
              </p>
            )}
          </header>

          <MeetingProgress meeting={meeting} />

          {/* The ribbon and the tabs stay in view together while the panel scrolls under them,
              so a tick's pulse is seen after its jump scrolls the Transcript. */}
          <div className="detail-bar" ref={tabBar}>
            <MeetingRibbon
              key={`${meeting.id}-${meeting.summary?.createdAt}`}
              transcript={meeting.finalTranscript}
              summary={meeting.summary}
              userNotes={meeting.userNotes}
              durationMs={meeting.durationMs}
              colours={colours}
              onJump={jumpTo}
            />
            <div
              className="detail-tabs"
              role="tablist"
              aria-label="Meeting"
              onKeyDown={onTabKeyDown}
            >
              {DETAIL_TABS.map((each, index) => (
                <button
                  key={each}
                  ref={(button) => {
                    if (button) tabButtons.current.set(each, button)
                    else tabButtons.current.delete(each)
                  }}
                  type="button"
                  role="tab"
                  id={tabId(each)}
                  aria-controls={panelId(each)}
                  aria-selected={each === tab}
                  aria-keyshortcuts={`Meta+${index + 1}`}
                  tabIndex={each === tab ? 0 : -1}
                  title={`${tabLabel[each]} (⌘${index + 1})`}
                  onClick={() => selectTab(each)}
                >
                  {tabLabel[each]}
                </button>
              ))}
            </div>
          </div>

          {/* Every panel stays mounted (hidden), so the User Notes keep what is being typed. */}
          <div
            role="tabpanel"
            id={panelId('summary')}
            aria-labelledby={tabId('summary')}
            hidden={tab !== 'summary'}
            className="detail-panel"
          >
            {meeting.stage === 'summarizing' && <p className="empty">Generating the Summary…</p>}
            {ready && meeting.summaryFailureReason && (
              <p role="alert" className="error summary-failed">
                Summary failed: {meeting.summaryFailureReason}
              </p>
            )}
            {ready && summaryStaleness && (
              <p className="summary-notice">
                Regenerate the Summary to use {missingFromSummary(summaryStaleness)}.
              </p>
            )}
            {(picker || summaryAction) && (
              <div className="summary-actions">
                {picker && (
                  <SummaryTemplatePicker
                    choices={picker.choices}
                    value={picker.value}
                    onPick={(template) => void pickTemplate(template)}
                  />
                )}
                {summaryAction && (
                  <button type="button" onClick={generateSummary}>
                    {summaryAction}
                  </button>
                )}
              </div>
            )}
            {templateError && (
              <p role="alert" className="error">
                {templateError}
              </p>
            )}
            {summaryError && <p className="error">{summaryError}</p>}
            {meeting.summary ? (
              <SummaryView
                meetingId={meeting.id}
                summary={meeting.summary}
                transcript={meeting.finalTranscript}
                colours={colours}
                onJump={jumpTo}
                onChanged={onChanged}
              />
            ) : (
              !meeting.summaryFailureReason &&
              meeting.stage !== 'summarizing' && (
                <p className="empty">
                  {ready
                    ? 'This Meeting has no Summary.'
                    : 'The Summary comes once the Final Transcript is ready.'}
                </p>
              )
            )}
          </div>

          <div
            role="tabpanel"
            id={panelId('notes')}
            aria-labelledby={tabId('notes')}
            hidden={tab !== 'notes'}
            className="detail-panel"
            ref={notesPanel}
          >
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
                rows={12}
                onSaved={() => markSummaryStale('notes')}
              />
            )}
          </div>

          <div
            role="tabpanel"
            id={panelId('transcript')}
            aria-labelledby={tabId('transcript')}
            hidden={tab !== 'transcript'}
            className="detail-panel"
          >
            {meeting.finalTranscript.length > 0 ? (
              <TranscriptView
                transcript={meeting.finalTranscript}
                colours={colours}
                highlighted={new Set(jumped?.segmentIds)}
              />
            ) : (
              <p className="empty">
                {ready
                  ? 'No speech was found in this audio.'
                  : meeting.stage === 'recording'
                    ? 'The Final Transcript comes after the Meeting stops.'
                    : 'No Final Transcript yet.'}
              </p>
            )}
          </div>
        </article>
      </main>
    </>
  )
}

const segmentElementId = (id: number): string => `segment-${id}`

/** Where the Meeting is in its pipeline, and what went wrong: above the tabs, whichever is open. */
function MeetingProgress({ meeting }: { meeting: MeetingDetail }): React.JSX.Element | null {
  switch (meeting.stage) {
    case 'ready':
      return meeting.failureReason ? (
        <p className="error meeting-progress">
          {meeting.failureReason.replace(/\.$/, '')}. The Final Transcript you see is the previous
          one.
        </p>
      ) : null
    case 'failed':
      return (
        <div className="meeting-problem">
          <p className="error">This Meeting failed: {meeting.failureReason ?? 'unknown reason'}</p>
          {/* A recorded Meeting keeps its audio when its Final Transcript fails. */}
          {meeting.source === 'live' && <FinishMeeting meeting={meeting} label="Try again" />}
        </div>
      )
    case 'interrupted':
      return (
        <div className="meeting-problem">
          <p className="error">
            Interrupted: {meeting.failureReason}. Finish it from the audio saved so far, or delete
            it.
          </p>
          <FinishMeeting meeting={meeting} label="Finish Meeting" />
        </div>
      )
    case 'recording':
      return (
        <p className="empty meeting-progress">
          Recording… The Final Transcript comes after the Meeting stops.
        </p>
      )
    case 'transcribing':
      return <p className="empty meeting-progress">Producing the Final Transcript…</p>
    case 'separating-speakers':
      return <p className="empty meeting-progress">Telling Speakers apart…</p>
    case 'summarizing':
      return null
  }
}

/** What changed since the Summary shown was generated, which it doesn't reflect yet. */
interface SummaryStaleness {
  /** The Meeting was transcribed again. */
  transcript: boolean
  speakers: boolean
  notes: boolean
  /** The name of a Summary template picked since, e.g. "Stand-up"; null when none was. */
  template: string | null
}

/** What a stale Summary lacks, e.g. "the new Speaker names and your User Notes". */
const missingFromSummary = ({ transcript, speakers, notes, template }: SummaryStaleness): string =>
  [
    transcript && 'the new Final Transcript',
    speakers && 'the new Speaker names',
    notes && 'your User Notes',
    template && `the ${template} template`
  ]
    .filter(Boolean)
    .join(' and ')

/** The title being renamed in place: Return saves, Escape or clicking elsewhere leaves it. */
function TitleForm({
  meeting,
  onSaved,
  onClose
}: {
  meeting: Meeting
  onSaved: () => Promise<void>
  onClose(): void
}): React.JSX.Element {
  const [draft, setDraft] = useState(meeting.title ?? '')
  const [error, setError] = useState<string | null>(null)

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    try {
      await window.meetingCopilot.renameMeeting(meeting.id, draft)
      onClose()
      await onSaved()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <form className="title-form" onSubmit={save}>
      <input
        aria-label="Title"
        className="title-input"
        value={draft}
        autoFocus
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
        onBlur={onClose}
      />
      {error && <p className="error">{error}</p>}
    </form>
  )
}

/** The Folder the Meeting is in, as a pop-up chip: a native menu moves it to another or none. */
function FolderChip({
  folder,
  folders,
  onMove
}: {
  folder: Meeting['folder']
  folders: Folder[]
  onMove(folderId: string | null): Promise<void>
}): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const current = folder?.id ?? null
  const name = folder?.name ?? 'No Folder'

  async function pick(): Promise<void> {
    setError(null)
    const moved = folderChoice(
      await window.meetingCopilot.showContextMenu(folderMenu(folders, current))
    )
    if (!moved || moved.folderId === current) return
    try {
      await onMove(moved.folderId)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <>
      <button
        type="button"
        className="chip folder-chip"
        aria-label={`Folder: ${name}`}
        aria-haspopup="menu"
        onClick={() => void pick()}
      >
        <FolderIcon />
        {name}
        <ChevronDownIcon />
      </button>
      {error && <p className="error">Could not move this Meeting: {error}</p>}
    </>
  )
}

/** The voices told apart in the Meeting, as chips in their colours; a click renames one. */
function SpeakerChips({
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
  const [renaming, setRenaming] = useState<string | null>(null)
  return (
    <ul className="speaker-chips" aria-label="Speakers">
      {speakers.map((speaker) => (
        <li key={speaker.label}>
          {speaker.label === renaming ? (
            <SpeakerForm
              meetingId={meetingId}
              speaker={speaker}
              onRenamed={onRenamed}
              onClose={() => setRenaming(null)}
            />
          ) : (
            <button
              type="button"
              className="chip speaker-chip"
              aria-label={`Rename ${speaker.name}`}
              title={speaker.name === speaker.label ? 'Rename' : `${speaker.label} · Rename`}
              onClick={() => setRenaming(speaker.label)}
            >
              <span
                className="speaker-dot"
                aria-hidden="true"
                data-speaker-colour={speakerColourOf(colours, speaker.name)}
              />
              {speaker.name}
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** A Speaker's name being edited in its chip: Return saves, Escape or clicking elsewhere leaves it. */
function SpeakerForm({
  meetingId,
  speaker,
  onRenamed,
  onClose
}: {
  meetingId: string
  speaker: Speaker
  onRenamed: () => Promise<void>
  onClose(): void
}): React.JSX.Element {
  const [draft, setDraft] = useState(speaker.name)
  const [error, setError] = useState<string | null>(null)

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    try {
      await window.meetingCopilot.renameSpeaker(meetingId, speaker.label, draft)
      onClose()
      await onRenamed()
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  return (
    <form className="speaker-form" onSubmit={save}>
      <input
        aria-label={`Name for ${speaker.label}`}
        className="speaker-input"
        value={draft}
        placeholder={speaker.label}
        autoFocus
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && onClose()}
        onBlur={onClose}
      />
      {error && <p className="error">{error}</p>}
    </form>
  )
}

/**
 * The Summary as a typeset list: Decisions, Action Items (each with a checkbox the User checks
 * off) and Open Questions.
 */
function SummaryView({
  meetingId,
  summary,
  transcript,
  colours,
  onJump,
  onChanged
}: {
  meetingId: string
  summary: Summary
  transcript: Segment[]
  /** The colours of the Meeting's Speakers, for the owner chips and the evidence. */
  colours: SpeakerColours
  onJump(target: JumpTarget): void
  /** Reloads the Meeting once an Action Item was checked off or opened again. */
  onChanged: () => Promise<void>
}): React.JSX.Element {
  // What the User just clicked, by item text, shown at once until the Meeting reloads with it.
  const [pending, setPending] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [checkError, setCheckError] = useState<string | null>(null)

  async function setDone(text: string, done: boolean): Promise<void> {
    setCheckError(null)
    setPending((current) => new Map(current).set(text, done))
    try {
      await window.meetingCopilot.setActionItemDone(meetingId, text, done)
      await onChanged()
    } catch (failure) {
      setCheckError(errorText(failure))
    } finally {
      setPending((current) => {
        const next = new Map(current)
        next.delete(text)
        return next
      })
    }
  }

  const evidence = (item: SummaryItem): React.JSX.Element => (
    <Evidence
      cited={citedSegments(transcript, item.evidenceSegmentIds)}
      colours={colours}
      onJump={onJump}
    />
  )

  return (
    <div className="summary">
      <SummaryList title="Decisions" name="decisions" empty="No Decisions were made.">
        {summary.decisions.map((item, index) => (
          <SummaryEntry key={index} text={item.text} evidence={evidence(item)} />
        ))}
      </SummaryList>
      <SummaryList
        title="Action Items"
        name="actionItems"
        empty="No Action Items were taken on."
        notice={
          checkError && (
            <p role="alert" className="error">
              {checkError}
            </p>
          )
        }
      >
        {summary.actionItems.map((item, index) => (
          <SummaryEntry
            key={index}
            text={item.text}
            done={pending.get(item.text) ?? item.done}
            onDoneChange={(done) => void setDone(item.text, done)}
            evidence={evidence(item)}
            details={
              (item.owner || item.dueDate) && (
                <>
                  {item.owner && (
                    <span
                      className="owner"
                      data-speaker-colour={speakerColourOf(colours, item.owner)}
                    >
                      {speakerShown(item.owner, transcript)}
                    </span>
                  )}
                  {item.dueDate && <span>Due {item.dueDate}</span>}
                </>
              )
            }
          />
        ))}
      </SummaryList>
      <SummaryList title="Open Questions" name="openQuestions" empty="No Open Questions were left.">
        {summary.openQuestions.map((item, index) => (
          <SummaryEntry key={index} text={item.text} evidence={evidence(item)} />
        ))}
      </SummaryList>
      <p className="summary-source">
        Generated by {summary.model} via {providerLabel[summary.provider]} ·{' '}
        {formatDate(summary.createdAt)}
      </p>
    </div>
  )
}

function SummaryList({
  title,
  name,
  empty,
  notice,
  children
}: {
  title: string
  name: string
  empty: string
  /** Said under the heading, e.g. why checking an item off failed. */
  notice?: React.ReactNode
  children: React.JSX.Element[]
}): React.JSX.Element {
  const headingId = `summary-${name}`
  return (
    <section aria-labelledby={headingId} className="summary-list">
      <h3 id={headingId}>{title}</h3>
      {notice}
      {children.length === 0 ? <p className="empty">{empty}</p> : <ul>{children}</ul>}
    </section>
  )
}

/**
 * One claim of the Summary. An Action Item (given `done`) has a checkbox before its text, named
 * by it, that checks it off or opens it again.
 */
function SummaryEntry({
  text,
  details,
  evidence,
  done,
  onDoneChange
}: {
  text: string
  details?: React.ReactNode
  evidence: React.ReactNode
  done?: boolean
  onDoneChange?(done: boolean): void
}): React.JSX.Element {
  const textId = useId()
  const checkable = done !== undefined
  return (
    <li
      className={checkable ? 'summary-item action-item' : 'summary-item'}
      data-done={checkable ? String(done) : undefined}
    >
      {checkable && (
        <input
          type="checkbox"
          className="action-item-check"
          aria-labelledby={textId}
          checked={done}
          onChange={(event) => onDoneChange?.(event.target.checked)}
        />
      )}
      <p id={textId} className="summary-item-text">
        {text}
      </p>
      {evidence}
      {details && <p className="summary-item-meta">{details}</p>}
    </li>
  )
}

/**
 * When a claim was said: its first cited Segment's time (and how many more). Hovering or
 * focusing it opens a popover with the cited Segments (text, Speaker, time); clicking it jumps to
 * them in the Transcript. Nothing for a claim whose Segments the transcript no longer has.
 */
function Evidence({
  cited,
  colours,
  onJump
}: {
  cited: Segment[]
  colours: SpeakerColours
  onJump(target: JumpTarget): void
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const popover = useRef<HTMLDivElement>(null)
  const id = useId()
  // CSS anchor positioning ties the popover to its button; the name must be a dashed ident.
  const anchor = `--evidence${id.replace(/[^\w-]/g, '')}`

  useEffect(() => {
    // In the top layer, so the pane's scrolling never clips it.
    if (open && canPopover) popover.current?.showPopover()
  }, [open])

  if (cited.length === 0) return null
  const times = cited.map((s) => formatTimestamp(s.startMs))

  return (
    <span
      className="evidence"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="evidence-time"
        style={{ anchorName: anchor } as React.CSSProperties}
        aria-label={`Show in the Transcript: ${times.join(', ')}`}
        aria-describedby={open ? id : undefined}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
        onClick={() => {
          setOpen(false)
          onJump({ segmentIds: cited.map((s) => s.id) })
        }}
      >
        <time>{times[0]}</time>
        {cited.length > 1 && <span className="evidence-more">+{cited.length - 1}</span>}
        <span aria-hidden="true"> ↗</span>
      </button>
      {open && (
        <div
          ref={popover}
          id={id}
          role="tooltip"
          popover={canPopover ? 'manual' : undefined}
          className="evidence-popover"
          style={{ positionAnchor: anchor } as React.CSSProperties}
        >
          <ol>
            {cited.map((segment) => (
              <li key={segment.id} data-speaker-colour={colours.get(segment.speaker ?? '')}>
                <p className="evidence-who">
                  <span className="evidence-speaker">{segment.speaker ?? 'Unknown Speaker'}</span>
                  <time>{formatTimestamp(segment.startMs)}</time>
                </p>
                <p className="evidence-text">{segment.text}</p>
              </li>
            ))}
          </ol>
          <p className="evidence-hint">Click to show it in the Transcript</p>
        </div>
      )}
    </span>
  )
}

/**
 * The Final Transcript as Turns: the Speaker's colour bar, their name in Headline weight and the
 * Turn's time in the margin. Each Segment can be highlighted and focused by a jump.
 */
function TranscriptView({
  transcript,
  colours,
  highlighted
}: {
  transcript: Segment[]
  colours: SpeakerColours
  highlighted: ReadonlySet<number>
}): React.JSX.Element {
  return (
    <ol className="transcript" aria-label="Final Transcript">
      {groupTurns(transcript).map((turn) => (
        <li
          key={turn.segments[0].id}
          className="turn"
          data-speaker-colour={colours.get(turn.speaker ?? '')}
        >
          <time className="turn-time">{formatTimestamp(turn.startMs)}</time>
          <div className="turn-body">
            {turn.speaker && <span className="segment-speaker">{turn.speaker}</span>}
            <p className="turn-text">
              {turn.segments.map((segment, index) => (
                <Fragment key={segment.id}>
                  {index > 0 && ' '}
                  <span
                    id={segmentElementId(segment.id)}
                    className="segment"
                    tabIndex={-1}
                    title={formatTimestamp(segment.startMs)}
                    aria-current={highlighted.has(segment.id) ? 'true' : undefined}
                  >
                    {segment.text}
                  </span>
                </Fragment>
              ))}
            </p>
          </div>
        </li>
      ))}
    </ol>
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
