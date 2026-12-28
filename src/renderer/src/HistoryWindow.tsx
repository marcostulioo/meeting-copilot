import { useCallback, useEffect, useRef, useState } from 'react'
import type { DeepLinkRefusal } from '../../engine/deep-link'
import type {
  Citation,
  Folder,
  FolderScope,
  MeetingDetail,
  MeetingListItem,
  SearchHit,
  TrashedMeeting
} from '../../engine/types'
import { AskPanel, type AskedQuestion } from './AskPanel'
import { ContextCopyPanel } from './ContextCopyPanel'
import { LinkMessage } from './LinkMessage'
import { FolderList, useMeetingDrop } from './Folders'
import { InterruptedMeetings } from './InterruptedMeetings'
import { errorText, UNTITLED } from './format'
import { AskIcon, RecentIcon, TrashIcon } from './icons'
import { MeetingList, SearchResults } from './MeetingList'
import { MeetingView, type Highlight } from './MeetingView'
import { PaneDivider, usePaneWidths } from './Panes'
import { PANES } from './pane-widths'
import { useNavigation } from './navigation'
import { confirmAndEmptyTrash, TrashDetail, TrashList } from './Trash'

export function HistoryWindow(): React.JSX.Element {
  // Read on render rather than at import time, so tests can install a fake preload API.
  const api = window.meetingCopilot
  const [allMeetings, setAllMeetings] = useState<MeetingListItem[]>([])
  // The Meetings the list shows: all of them (undefined), a Folder's or those in none. Every
  // Meeting carries its Folder, so the list is filtered here, with no IPC call per Folder.
  const [scope, setScope] = useState<FolderScope | undefined>()
  const meetings = scope
    ? allMeetings.filter((m) => (m.folder?.id ?? null) === scope.folderId)
    : allMeetings
  const [folders, setFolders] = useState<Folder[]>([])
  // The Trash: its Meetings, whether the list pane shows them, and the one selected there.
  const [trash, setTrash] = useState<TrashedMeeting[]>([])
  const [trashOpen, setTrashOpen] = useState(false)
  const [trashSelectedId, setTrashSelectedId] = useState<string | null>(null)
  const trashSelected = trash.find((m) => m.id === trashSelectedId)
  const [moveError, setMoveError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<MeetingDetail | undefined>()
  // The selected Meeting is not in the app (a link or the menu bar named one deleted meanwhile).
  const [missing, setMissing] = useState(false)
  // Why the last meetingcopilot:// link opened no Meeting, until another Meeting opens.
  const [refusal, setRefusal] = useState<DeepLinkRefusal | null>(null)
  const [highlight, setHighlight] = useState<Highlight | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  // What a Meeting's context menu last did (or why it failed), shown above the list.
  const [listNotice, setListNotice] = useState<{ text: string; failed: boolean } | null>(null)
  // The "New Folder" name field in the sidebar (also opened from the app menu).
  const [creatingFolder, setCreatingFolder] = useState(false)
  const panes = usePaneWidths()
  const [exportFailure, setExportFailure] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  // "Copy as context…": while on, ready Meetings in the list get a checkbox.
  const [selecting, setSelecting] = useState(false)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  // The main pane shows the selected Meeting, or the Questions asked while the window is open
  // (kept here, never stored; newest first).
  const [askOpen, setAskOpen] = useState(false)
  const [asked, setAsked] = useState<AskedQuestion[]>([])
  const nextQuestionId = useRef(0)
  // Whether the Meeting shown was opened from a Citation, to offer the way back.
  const [fromCitation, setFromCitation] = useState(false)
  const [hits, setHits] = useState<SearchHit[] | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const latestSearch = useRef(0)
  const latestList = useRef(0)
  // Engine events re-run the current search; a ref keeps the subscription stable while typing.
  const currentQuery = useRef(query)
  currentQuery.current = query
  const searching = query.trim() !== ''

  // Engine events re-run the search in the Folder shown; a ref keeps the subscription stable.
  const currentScope = useRef(scope)
  currentScope.current = scope

  const refreshList = useCallback(async () => {
    // Lists can answer out of order (several engine events in a row); only the latest one counts.
    const list = ++latestList.current
    const [all, folderList, trashed] = await Promise.all([
      api.listMeetings(),
      api.listFolders(),
      api.listTrash()
    ])
    if (list !== latestList.current) return
    setAllMeetings(all)
    setFolders(folderList)
    setTrash(trashed)
  }, [api])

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
        const found = await api.searchMeetings(text, currentScope.current)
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

  // Another Folder shown: search again, within it.
  useEffect(() => {
    void runSearch(currentQuery.current)
  }, [runSearch, scope])

  useEffect(() => {
    void runSearch(query)
  }, [query, runSearch])

  useEffect(() => {
    setMissing(false)
    if (!selectedId) {
      setDetail(undefined)
      return
    }
    let current = true
    void api.getMeeting(selectedId).then((meeting) => {
      if (!current) return
      setDetail(meeting)
      setMissing(meeting === undefined)
    })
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
  titles.current = new Map(allMeetings.map((m) => [m.id, m.title]))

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
        // Moved to the Trash or deleted for good: either way it leaves the list and the detail.
        if (event.type === 'meeting-deleted' || event.type === 'meeting-trashed') {
          forgetMeeting(event.meetingId)
          return
        }
        if (event.type === 'meeting-restored') {
          void refreshList()
          void runSearch(currentQuery.current)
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

  /** Moves a Meeting to a Folder (or to none), then shows where it is now. Throws on failure. */
  async function moveMeeting(meetingId: string, folderId: string | null): Promise<void> {
    setMoveError(null)
    await api.moveMeeting(meetingId, folderId)
    await refreshSelected()
  }

  /** A Meeting dropped on a Folder: a failure shows in the sidebar. */
  async function dropMeeting(meetingId: string, folderId: string | null): Promise<void> {
    try {
      await moveMeeting(meetingId, folderId)
    } catch (error) {
      setMoveError(errorText(error))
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

  function startSelecting(): void {
    // Ticks must stay in view: search results have no checkboxes.
    setQuery('')
    setSelecting(true)
  }

  // The app menu's File commands (Settings… opens its window from the main process).
  const commands = useRef({ importAudio, startSelecting })
  commands.current = { importAudio, startSelecting }
  useEffect(
    () =>
      api.onHistoryCommand((command) => {
        if (command === 'import-audio') void commands.current.importAudio()
        else if (command === 'new-folder') setCreatingFolder(true)
        else commands.current.startSelecting()
      }),
    [api]
  )

  /**
   * Shows a Meeting, at where a search hit matched (the top for a title or none) or at a moment
   * (`{ source: 'time', startMs }`, for deep links): the detail jumps there in its Transcript.
   */
  function open(meetingId: string, match: Highlight | null): void {
    setTrashOpen(false)
    setSelectedId(meetingId)
    setHighlight(match && { ...match })
    setAskOpen(false)
    setFromCitation(false)
    setRefusal(null)
  }

  // The menu bar's recent Meetings open the window at one of them; a meetingcopilot:// link at
  // a moment of one (or with why it can't).
  useNavigation((navigation) => {
    if (navigation.type === 'meeting') {
      const { meetingId, atMs } = navigation
      open(meetingId, atMs === undefined ? null : { source: 'time', startMs: atMs })
    } else if (navigation.type === 'link-refused') {
      setSelectedId(null)
      setHighlight(null)
      setAskOpen(false)
      setTrashOpen(false)
      setRefusal(navigation.reason)
    }
  })

  /** Shows the Meeting a Citation points at, scrolled to its Segment. */
  function openCitation(citation: Citation): void {
    open(citation.meetingId, {
      source: 'segment',
      segmentId: citation.segmentId,
      startMs: citation.startMs
    })
    setFromCitation(true)
  }

  /** Asks a Question within the Folder shown. */
  function askQuestion(question: string): void {
    const id = ++nextQuestionId.current
    setAsked((list) => [
      { id, question, scope, folderName: scopeName(scope, folders), outcome: { state: 'asking' } },
      ...list
    ])
    sendQuestion({ id, question, scope })
  }

  /** Asks a Question again in place, within the Folder it was asked in. */
  function retryQuestion(entry: AskedQuestion): void {
    setAsked((list) =>
      list.map((other) =>
        other.id === entry.id ? { ...other, outcome: { state: 'asking' } } : other
      )
    )
    sendQuestion(entry)
  }

  /** Sends a Question; its Answer replaces "asking" when it arrives. */
  function sendQuestion(asked: Pick<AskedQuestion, 'id' | 'question' | 'scope'>): void {
    const update = (outcome: AskedQuestion['outcome']): void =>
      setAsked((list) =>
        list.map((entry) => (entry.id === asked.id ? { ...entry, outcome } : entry))
      )
    api.askMeetings(asked.question, asked.scope).then(
      (answer) => update({ state: 'answered', answer }),
      (error: unknown) => update({ state: 'failed', reason: errorText(error) })
    )
  }

  /** Shows the Meetings outside the Trash: in the scope, or all of them for none. */
  function showMeetings(next: FolderScope | undefined): void {
    setScope(next)
    setAskOpen(false)
    setTrashOpen(false)
    setRefusal(null)
  }

  function showTrash(): void {
    setTrashOpen(true)
    setAskOpen(false)
    setListNotice(null)
    setRefusal(null)
  }

  /** A Meeting restored from the Trash's detail: shown where it is back, in Recent. */
  function restored(meetingId: string): void {
    setScope(undefined)
    open(meetingId, null)
  }

  async function emptyTrash(): Promise<void> {
    const failure = await confirmAndEmptyTrash(trash.length)
    if (failure) setListNotice(failure)
  }

  const inFolder = scope?.folderId != null
  const listTitle = trashOpen ? 'Trash' : inFolder ? folderNameIn(scope, folders) : 'Recent'
  const noFolderDrop = useMeetingDrop((meetingId) => void dropMeeting(meetingId, null))
  const { widths } = panes

  return (
    <div
      className="layout"
      style={
        {
          '--sidebar-width': `${widths.sidebar}px`,
          '--list-width': `${widths.list}px`
        } as React.CSSProperties
      }
    >
      <aside className="sidebar">
        {/* The window buttons sit in this row of the hidden title bar; it moves the window. */}
        <div className="toolbar" />
        <nav className="sidebar-scroll" aria-label="Sidebar">
          <ul className="sidebar-list">
            <li>
              <button
                type="button"
                className={
                  !inFolder && !askOpen && !trashOpen ? 'sidebar-item selected' : 'sidebar-item'
                }
                aria-pressed={!inFolder && !trashOpen}
                onClick={() => showMeetings(undefined)}
              >
                <RecentIcon />
                <span className="sidebar-label">Recent</span>
              </button>
            </li>
            <li>
              <button
                type="button"
                className={askOpen ? 'sidebar-item selected' : 'sidebar-item'}
                aria-pressed={askOpen}
                onClick={() => {
                  setAskOpen(true)
                  setTrashOpen(false)
                }}
              >
                <AskIcon />
                <span className="sidebar-label">Ask</span>
              </button>
            </li>
            <li>
              <button
                type="button"
                className={trashOpen && !askOpen ? 'sidebar-item selected' : 'sidebar-item'}
                aria-pressed={trashOpen}
                onClick={showTrash}
              >
                <TrashIcon />
                <span className="sidebar-label">Trash</span>
                {trash.length > 0 && <span className="folder-count">{trash.length}</span>}
              </button>
            </li>
          </ul>
          <FolderList
            folders={folders}
            selectedId={inFolder && !askOpen && !trashOpen ? scope.folderId : null}
            creating={creatingFolder}
            onCreatingChange={setCreatingFolder}
            onSelect={(folderId) => showMeetings({ folderId })}
            onChanged={refreshSelected}
            onDeleted={(folderId) => {
              if (scope?.folderId === folderId) setScope(undefined)
            }}
            onMove={dropMeeting}
          />
        </nav>
      </aside>
      <PaneDivider
        label="Resize the sidebar"
        width={widths.sidebar}
        min={PANES.sidebar.min}
        max={panes.max.sidebar}
        left={widths.sidebar}
        onResize={(width) => panes.resize('sidebar', width)}
        onCommit={panes.save}
      />
      <section className="list-pane" aria-label="Meeting list">
        <header className="toolbar">
          <h1>{listTitle}</h1>
          <div className="toolbar-actions">
            {trashOpen ? (
              <button
                type="button"
                className="toolbar-button"
                disabled={trash.length === 0}
                onClick={() => void emptyTrash()}
              >
                Empty Trash
              </button>
            ) : (
              !selecting && (
                <button type="button" className="toolbar-button" onClick={startSelecting}>
                  Copy as context…
                </button>
              )
            )}
          </div>
        </header>
        {trashOpen ? (
          <div className="list-scroll">
            {listNotice && (
              <p
                role={listNotice.failed ? 'alert' : 'status'}
                className={listNotice.failed ? 'error' : 'notice'}
              >
                {listNotice.text}
              </p>
            )}
            {trash.length === 0 ? (
              <div className="empty-list">
                <p className="empty">The Trash is empty.</p>
              </div>
            ) : (
              <TrashList
                meetings={trash}
                selectedId={trashSelectedId}
                onSelect={setTrashSelectedId}
                notify={setListNotice}
              />
            )}
          </div>
        ) : (
          <>
            <div className="list-filters">
              <input
                type="search"
                aria-label="Search Meetings"
                placeholder={searchPlaceholder(scope, folders)}
                disabled={selecting}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {!inFolder && (
                <div className="chips">
                  <button
                    type="button"
                    className={['chip', noFolderDrop.over && 'drop-target']
                      .filter(Boolean)
                      .join(' ')}
                    aria-pressed={scope?.folderId === null}
                    onClick={() => setScope(scope ? undefined : { folderId: null })}
                    {...noFolderDrop.handlers}
                  >
                    No Folder
                  </button>
                </div>
              )}
            </div>
            <div className="list-scroll">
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
              {/* Shown whatever the Folder, so an interrupted Meeting is never out of sight. */}
              <InterruptedMeetings
                meetings={allMeetings.filter((m) => m.stage === 'interrupted')}
              />
              {moveError && <p className="error">Could not move the Meeting: {moveError}</p>}
              {importError && <p className="error">{importError}</p>}
              {exportFailure && <p className="error">{exportFailure}</p>}
              {listNotice && (
                <p
                  role={listNotice.failed ? 'alert' : 'status'}
                  className={listNotice.failed ? 'error' : 'notice'}
                >
                  {listNotice.text}
                </p>
              )}
              {searching && searchError && <p className="error">Search failed: {searchError}</p>}
              {searching ? (
                hits && <SearchResults query={query} hits={hits} onOpen={open} />
              ) : meetings.length === 0 ? (
                <div className="empty-list">
                  <p className="empty">{emptyListText(scope, folders)}</p>
                  {allMeetings.length === 0 && (
                    <button type="button" onClick={importAudio}>
                      Import audio…
                    </button>
                  )}
                </div>
              ) : (
                <MeetingList
                  meetings={meetings}
                  folders={folders}
                  selectedId={selectedId}
                  selecting={selecting}
                  ticked={ticked}
                  onToggle={toggle}
                  onOpen={(meetingId) => open(meetingId, null)}
                  actions={{
                    move: dropMeeting,
                    renamed: refreshSelected,
                    notify: setListNotice
                  }}
                />
              )}
            </div>
          </>
        )}
      </section>
      <PaneDivider
        label="Resize the Meeting list"
        width={widths.list}
        min={PANES.list.min}
        max={panes.max.list}
        left={widths.sidebar + widths.list}
        onResize={(width) => panes.resize('list', width)}
        onCommit={panes.save}
      />
      <div className="content">
        {trashOpen && !askOpen ? (
          <>
            <header className="toolbar" />
            <main className="detail">
              {trashSelected ? (
                <TrashDetail
                  key={trashSelected.id}
                  meeting={trashSelected}
                  onRestored={restored}
                  notify={setListNotice}
                />
              ) : (
                <p className="empty trash-hint">
                  Select a Meeting in the Trash to restore it or delete it now. Meetings in the
                  Trash are deleted for good 30 days after they were moved there.
                </p>
              )}
            </main>
          </>
        ) : !askOpen && detail ? (
          // The Meeting fills the toolbar row with its actions.
          <MeetingView
            key={detail.id}
            meeting={detail}
            folders={folders}
            onMove={(folderId) => moveMeeting(detail.id, folderId)}
            highlight={highlight}
            onChanged={refreshSelected}
            onAsk={() => setAskOpen(true)}
            onBack={fromCitation ? () => setAskOpen(true) : undefined}
          />
        ) : (
          <>
            <header className="toolbar" />
            <main className="detail">
              {askOpen ? (
                <AskPanel
                  asked={asked}
                  onAsk={askQuestion}
                  onRetry={retryQuestion}
                  folderName={scopeName(scope, folders)}
                  onOpenCitation={openCitation}
                />
              ) : refusal || (selectedId && missing) ? (
                <LinkMessage reason={refusal ?? 'unknown-meeting'} onShowTrash={showTrash} />
              ) : (
                <p className="empty">Select a Meeting to see its transcript.</p>
              )}
            </main>
          </>
        )}
      </div>
    </div>
  )
}

/** The name of the Folder the scope shows. */
const folderNameIn = (scope: FolderScope, folders: Folder[]): string =>
  folders.find((f) => f.id === scope.folderId)?.name ?? 'this Folder'

/** The Folder a scope shows, as the sidebar names it; null for all Meetings. */
function scopeName(scope: FolderScope | undefined, folders: Folder[]): string | null {
  if (!scope) return null
  return scope.folderId === null ? 'No Folder' : folderNameIn(scope, folders)
}

function searchPlaceholder(scope: FolderScope | undefined, folders: Folder[]): string {
  if (!scope) return 'Search titles and transcripts'
  if (scope.folderId === null) return 'Search Meetings in no Folder'
  return `Search in ${folderNameIn(scope, folders)}`
}

function emptyListText(scope: FolderScope | undefined, folders: Folder[]): string {
  if (!scope)
    return 'No Meetings yet. Import an mp3, m4a or wav file to start, or record one from the menu bar.'
  if (scope.folderId === null) return 'Every Meeting is in a Folder.'
  return `No Meetings in ${folderNameIn(scope, folders)} yet.`
}
