import type {
  Answer,
  Channel,
  ContextCopy,
  CopyablePart,
  EngineEvent,
  ExportSettings,
  FloatingWindowMode,
  Folder,
  FolderRef,
  FolderScope,
  MeetingDetail,
  MeetingListItem,
  SearchHit,
  Segment,
  Settings,
  SettingsState,
  SummaryTemplateId,
  TranscriptionModel,
  TrashedMeeting
} from '../../src/engine/types'
import { summaryPreview } from '../../src/engine/meeting-preview'
import { SUMMARY_TEMPLATES } from '../../src/engine/summary-templates'
import type {
  AssistantConfig,
  CallDetectionStatus,
  Confirmation,
  ContextMenuItem,
  HistoryCommand,
  ImportResult,
  MeetingCopilotApi,
  Navigation,
  ShortcutStatus
} from '../../src/shared/ipc'
import type { DownloadProgress, ModelStatus, SetupStatus } from '../../src/setup/types'

/**
 * In-memory stand-in for the preload API (`window.meetingCopilot`). Tests seed Meetings,
 * decide what the next import returns and push engine events, then look at the window.
 */
export class FakeMeetingCopilotApi implements MeetingCopilotApi {
  private readonly meetings = new Map<string, MeetingDetail>()
  private readonly listeners = new Set<(event: EngineEvent) => void>()
  private readonly searchAnswers = new Map<string, SearchHit[]>()
  /** Folders by ID, as the engine stores them (their Meeting counts are computed). */
  private readonly folders = new Map<string, FolderRef>()
  private nextFolderId = 0
  private folderFailure: unknown
  /** The scope of each search the window made, in order (undefined: all Meetings). */
  readonly searchScopes: (FolderScope | undefined)[] = []
  /** Every Meeting move the window asked for, in order. */
  readonly moves: { meetingId: string; folderId: string | null }[] = []
  private nextDelete: (id: string) => Promise<void> = async (id) => {
    this.meetings.delete(id)
    this.trash.delete(id)
    this.emit({ type: 'meeting-deleted', meetingId: id })
  }
  /** The Meetings in the Trash, by ID, each with when it was moved there. */
  private readonly trash = new Map<string, { meeting: MeetingDetail; trashedAt: string }>()
  /** When the next Meetings are moved to the Trash (ISO 8601). */
  trashTime = '2026-12-20T10:00:00.000Z'
  /** Every Meeting the window moved to the Trash, restored, and every Empty Trash, in order. */
  readonly trashed: string[] = []
  readonly restored: string[] = []
  emptiedTrash = 0
  private trashFailure: unknown
  private restoreFailure: unknown
  private emptyTrashFailure: unknown
  /** Every Question the window asked, with the Folder scope it asked in, in order. */
  readonly questions: { question: string; scope: FolderScope | undefined }[] = []
  private nextAnswer: (question: string, scope: FolderScope | undefined) => Promise<Answer> =
    async () => ({ kind: 'not-found', reason: 'unsupported', windowDays: 30 })
  /** Every query the window searched for, in order. */
  readonly searches: string[] = []
  private searchError: unknown
  /** How many times the window subscribed to engine events. */
  subscriptionCount = 0
  /** When set, searchMeetings waits for the test to release each answer. */
  private heldSearches: Map<string, () => void> | undefined
  private nextImport: () => Promise<ImportResult> = async () => ({ imported: [], failed: [] })
  private regenerateFailure: unknown
  private finishFailure: unknown
  private retranscribeFailure: unknown
  /** IDs of the Meetings the User asked to transcribe again, in order. */
  readonly retranscribeRequests: string[] = []
  /** IDs of the Meetings the User asked to finish (or try again), in order. */
  readonly finishRequests: string[] = []
  private renameFailure: unknown
  private speakerRenameFailure: unknown
  private actionItemFailure: unknown
  /** Each Action Item checked off or opened again, in order. */
  readonly actionItemChanges: { meetingId: string; text: string; done: boolean }[] = []
  /** IDs of the Meetings the User asked to summarize again, in order. */
  readonly regenerateRequests: string[] = []
  /** When set, getMeeting waits for the test to release each answer. */
  private heldAnswers: Map<string, () => void> | undefined
  /** Where the next "Export…" saves; null is the User canceling the save dialog. */
  private nextExport: (id: string) => Promise<string | null> = async () => null
  /** IDs of the Meetings the User exported, in order. */
  readonly exports: string[] = []
  /** What the User put on the clipboard, in order. */
  readonly clipboard: { meetingId: string; part: CopyablePart }[] = []
  private copyFailure: unknown
  /** The Meetings of each "Copy as context", in the order the window gave them. */
  readonly contextCopies: string[][] = []
  private nextContext: Omit<ContextCopy, 'meetingCount'> = {
    tokenEstimate: 100,
    tokenBudget: 150_000,
    trimmedMeetings: 0
  }
  private contextCopyFailure: unknown
  /** The auto-export setting as the engine stores it. */
  exportSettings: ExportSettings = { autoExport: false, folder: null }
  private settingsFailure: unknown
  /** The folder the next "Choose folder…" picks; null is the User canceling. */
  private nextFolder: string | null = null

  /** The Settings as the engine holds them; tests may set them before rendering. */
  settings: SettingsState = {
    summaryProvider: 'openrouter',
    openRouterModel: 'deepseek/deepseek-v4.1-flash',
    groqModel: 'openai/gpt-oss-120b',
    groqZdrConfirmed: false,
    ollamaBaseUrl: 'http://localhost:11434/v1',
    ollamaModel: 'qwen3:8b',
    summaryLanguage: null,
    vocabulary: [],
    vocabularyInPrompt: 0,
    audioRetentionDays: 0,
    transcriptionModel: null,
    transcriptionModels: [
      aTranscriptionModel({
        file: 'ggml-large-v3-turbo-q5_0.bin',
        name: 'Large v3 Turbo (q5_0)',
        default: true
      }),
      aTranscriptionModel({
        file: 'ggml-large-v3-turbo.bin',
        name: 'Large v3 Turbo',
        sizeMb: 1549,
        memoryMb: 1900,
        werPercent: 5.6,
        realTimeFactor: 0.061,
        installed: false
      }),
      aTranscriptionModel({
        file: 'ggml-small.bin',
        name: 'Small',
        sizeMb: 465,
        memoryMb: 830,
        werPercent: 11.2,
        realTimeFactor: 0.035
      })
    ],
    removeEcho: true,
    contextTokenBudget: 150_000,
    offerToRecordCalls: false,
    stopWhenCallEnds: false,
    callApps: ['us.zoom.xos', 'com.google.Chrome'],
    knownCallApps: [
      { bundleId: 'us.zoom.xos', name: 'Zoom', browser: false },
      { bundleId: 'com.google.Chrome', name: 'Google Chrome', browser: true }
    ],
    vectorRetentionDays: 30,
    userName: '',
    defaultSummaryTemplate: 'default',
    customSummaryInstructions: '',
    summaryTemplates: SUMMARY_TEMPLATES.map((template) => ({ ...template })),
    openRouterApiKey: 'missing',
    groqApiKey: 'missing'
  }
  /**
   * Call detection as the main process reports it. Like the app, saving Settings starts the
   * helper when offers are on and stops it when they are off, unless it is unavailable.
   */
  callDetectionStatus: CallDetectionStatus = { watcher: { state: 'off' }, recentMicrophoneApps: [] }
  /** Every change the window asked for, in order. */
  readonly settingsChanges: Partial<Settings>[] = []
  private updateSettingsFailure: unknown
  /** Every Summary template the User picked for a Meeting, in order. */
  readonly summaryTemplateChanges: { meetingId: string; template: SummaryTemplateId }[] = []
  private summaryTemplateFailure: unknown
  private apiKeyFailure: unknown
  /** How many times the User asked to open the Settings window. */
  openSettingsCount = 0
  /** The Provisional Transcript of each Meeting being recorded, as the engine holds it. */
  readonly provisionalTranscripts = new Map<string, Segment[]>()
  /** IDs of the Meetings the User asked to stop, in order. */
  readonly stopRequests: string[] = []
  private stopFailure: unknown
  /** Every User Notes save the window made, in order. */
  readonly userNotesSaves: { meetingId: string; notes: string }[] = []
  private userNotesFailure: unknown
  /** When set, each User Notes save waits for the test to settle it, by call order. */
  private heldNotesSaves: { settle(error?: unknown): void }[] | undefined

  /** Makes the next "Stop Meeting" calls fail, as the engine refuses them. */
  stopWillThrow(error: unknown): void {
    this.stopFailure = error
  }

  /** Makes the next User Notes saves fail, as when the engine refuses them. */
  userNotesWillThrow(error: unknown): void {
    this.userNotesFailure = error
  }

  /**
   * Makes User Notes saves wait until the test settles them, in any order: `succeed(n)` or
   * `fail(n, error)` for the nth save (from 0). `count` says how many arrived.
   */
  holdUserNotesSaves(): {
    count(): number
    succeed(n: number): void
    fail(n: number, error: unknown): void
  } {
    const held: { settle(error?: unknown): void }[] = []
    this.heldNotesSaves = held
    return {
      count: () => held.length,
      succeed: (n) => held[n].settle(),
      fail: (n, error) => held[n].settle(error)
    }
  }

  /** The global shortcut as the main process holds it; tests may set it before rendering. */
  shortcut: ShortcutStatus = { accelerator: 'Alt+Command+R', label: '⌥⌘R', registered: true }
  /** Every shortcut the window asked for, in order. */
  readonly shortcutChanges: string[] = []
  private shortcutAnswer: (accelerator: string) => ShortcutStatus = (accelerator) => ({
    accelerator,
    label: accelerator,
    registered: true
  })

  /** What the next shortcut changes answer, e.g. the label the main process would give. */
  shortcutWillBecome(status: ShortcutStatus): void {
    this.shortcutAnswer = () => status
  }

  /** Makes the next shortcut changes fail, as when another app holds it. */
  shortcutWillThrow(error: unknown): void {
    this.shortcutAnswer = () => {
      throw error
    }
  }

  /** The Mark moment shortcut as the main process holds it; tests may set it before rendering. */
  markShortcut: ShortcutStatus = { accelerator: 'Alt+Command+K', label: '⌥⌘K', registered: true }
  /** Every Mark moment shortcut the window asked for, in order. */
  readonly markShortcutChanges: string[] = []
  private markShortcutAnswer: (accelerator: string) => ShortcutStatus = (accelerator) => ({
    accelerator,
    label: accelerator,
    registered: true
  })

  /** Makes the next Mark moment shortcut changes fail, e.g. with the recording shortcut. */
  markShortcutWillThrow(error: unknown): void {
    this.markShortcutAnswer = () => {
      throw error
    }
  }

  /** IDs of the Meetings the User marked a moment of, in order. */
  readonly marks: string[] = []
  /** Where on the timeline the next mark lands, as the engine reads it from the audio. */
  nextMarkAtMs = 42_000
  private markFailure: unknown

  /** Makes the next marks fail, as when the Meeting just stopped. */
  markWillThrow(error: unknown): void {
    this.markFailure = error
  }

  /** The floating window's mode as the engine remembers it; tests may set it before rendering. */
  floatingMode: FloatingWindowMode = 'full'
  /** Every mode the window asked for, in order. */
  readonly floatingModeChanges: FloatingWindowMode[] = []
  /** Every time the pill asked to slide its notes out (true) or back in (false), in order. */
  readonly floatingExpansions: boolean[] = []

  /** Makes the next Settings changes fail, as the engine refuses invalid values. */
  updateSettingsWillThrow(error: unknown): void {
    this.updateSettingsFailure = error
  }

  /** Makes the next API key saves fail, as when this Mac cannot encrypt. */
  saveApiKeyWillThrow(error: unknown): void {
    this.apiKeyFailure = error
  }

  /** Adds or replaces a Meeting, as the engine would have stored it. */
  save(meeting: MeetingDetail): MeetingDetail {
    this.meetings.set(meeting.id, meeting)
    return meeting
  }

  /** What the next "Import audio…" returns: the files the engine imported and the ones it refused. */
  importWillReturn(result: Partial<ImportResult>): void {
    this.nextImport = async () => {
      for (const meeting of result.imported ?? []) {
        this.save({
          ...meeting,
          finalTranscript: [],
          speakers: [],
          summary: null,
          userNotes: '',
          summaryTemplate: null,
          participants: [],
          nameSuggestions: []
        })
      }
      return { imported: result.imported ?? [], failed: result.failed ?? [] }
    }
  }

  /** What searching for exactly `query` returns; any other query finds nothing. */
  searchFinds(query: string, hits: SearchHit[]): void {
    this.searchAnswers.set(query, hits)
  }

  searchWillThrow(error: unknown): void {
    this.searchError = error
  }

  /** How the next Questions are answered (by default: nothing found). */
  answerWith(answer: (question: string, scope: FolderScope | undefined) => Promise<Answer>): void {
    this.nextAnswer = answer
  }

  /** Makes Question answers wait until `release()` is called, to simulate a slow provider. */
  holdAnswers(): { release(): void } {
    let release = (): void => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    const answer = this.nextAnswer
    this.nextAnswer = async (question, scope) => {
      await held
      return answer(question, scope)
    }
    return { release: () => release() }
  }

  async askMeetings(question: string, scope?: FolderScope): Promise<Answer> {
    this.questions.push({ question, scope })
    return this.nextAnswer(question, scope)
  }

  deleteWillThrow(error: unknown): void {
    this.nextDelete = () => Promise.reject(error)
  }

  importWillThrow(error: unknown): void {
    this.nextImport = () => Promise.reject(error)
  }

  /** Makes the next "generate Summary" calls fail, as the engine refuses them. */
  regenerateWillThrow(error: unknown): void {
    this.regenerateFailure = error
  }

  /** Makes the next "Finish" / "Try again" calls fail, as the engine refuses them. */
  finishWillThrow(error: unknown): void {
    this.finishFailure = error
  }

  /** Makes the next "Transcribe again" calls fail, as the engine refuses them. */
  retranscribeWillThrow(error: unknown): void {
    this.retranscribeFailure = error
  }

  /** Makes the next renames fail, as the engine refuses them. */
  renameWillThrow(error: unknown): void {
    this.renameFailure = error
  }

  /** The next export saves to `filePath`, or is canceled when it is null. */
  exportWillSaveTo(filePath: string | null): void {
    this.nextExport = async (id) => {
      if (filePath !== null) this.exports.push(id)
      return filePath
    }
  }

  exportWillThrow(error: unknown): void {
    this.nextExport = () => Promise.reject(error)
  }

  /** How the next "Copy as context" fits its token budget. */
  contextWillBe(result: Omit<ContextCopy, 'meetingCount'>): void {
    this.nextContext = result
  }

  contextCopyWillThrow(error: unknown): void {
    this.contextCopyFailure = error
  }

  copyWillThrow(error: unknown): void {
    this.copyFailure = error
  }

  /** Makes saving the export settings fail, as the engine refuses them. */
  exportSettingsWillThrow(error: unknown): void {
    this.settingsFailure = error
  }

  /** What the folder picker returns next. */
  folderPickerWillReturn(folder: string | null): void {
    this.nextFolder = folder
  }

  /** Makes the next Speaker renames fail, as the engine refuses them. */
  renameSpeakerWillThrow(error: unknown): void {
    this.speakerRenameFailure = error
  }

  /** Makes checking Action Items off (or opening them again) fail, as the engine refuses it. */
  actionItemDoneWillThrow(error: unknown): void {
    this.actionItemFailure = error
  }

  /** Delivers an engine event to the window, as the main process forwards it. */
  emit(event: EngineEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  get listenerCount(): number {
    return this.listeners.size
  }

  /** Makes getMeeting answers wait until `release(id)` is called, to simulate a slow main process. */
  holdMeetingAnswers(): { release(id: string): void } {
    const held = new Map<string, () => void>()
    this.heldAnswers = held
    return {
      release: (id) => {
        held.get(id)?.()
        held.delete(id)
      }
    }
  }

  /** Like the engine: whether the Meeting is in the scope (every one is without a scope). */
  private inScope(meetingId: string, scope: FolderScope | undefined): boolean {
    if (!scope) return true
    return (this.meetings.get(meetingId)?.folder?.id ?? null) === scope.folderId
  }

  async listMeetings(scope?: FolderScope): Promise<MeetingListItem[]> {
    return [...this.meetings.values()]
      .filter((meeting) => this.inScope(meeting.id, scope))
      .map(({ finalTranscript, speakers, summary, userNotes: _, ...meeting }) => {
        // As the engine lists them: every Speaker heard, in order, as the User named them.
        const names = new Map(speakers.map((s) => [s.label, s.name]))
        const heard = [...finalTranscript]
          .sort((a, b) => a.startMs - b.startMs)
          .flatMap((s) => (s.speaker ? [s.speaker] : []))
        return {
          ...meeting,
          preview: summaryPreview(summary),
          speakers: [...new Set(heard)].map((label) => ({
            label,
            name: names.get(label) ?? label
          }))
        }
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  /** Every context menu the window showed, in order. */
  readonly contextMenus: ContextMenuItem[][] = []
  private menuChoices: (string | null)[] = []

  /** What the User picks in the next context menus, in order (null: dismissed). */
  chooseFromMenu(...ids: (string | null)[]): void {
    this.menuChoices.push(...ids)
  }

  async showContextMenu(items: ContextMenuItem[]): Promise<string | null> {
    this.contextMenus.push(items)
    return this.menuChoices.shift() ?? null
  }

  /** Every confirmation sheet the window showed, in order. */
  readonly confirmations: Confirmation[] = []
  private confirmAnswer = true

  /** Whether the User goes ahead in the next confirmation sheets (yes by default). */
  confirmWill(answer: boolean): void {
    this.confirmAnswer = answer
  }

  async confirm(confirmation: Confirmation): Promise<boolean> {
    this.confirmations.push(confirmation)
    return this.confirmAnswer
  }

  private readonly historyListeners = new Set<(command: HistoryCommand) => void>()

  /** The User picks an app menu command the history window runs (e.g. File › Import Audio…). */
  command(command: HistoryCommand): void {
    for (const listener of this.historyListeners) listener(command)
  }

  onHistoryCommand(listener: (command: HistoryCommand) => void): () => void {
    this.historyListeners.add(listener)
    return () => this.historyListeners.delete(listener)
  }

  async getMeeting(id: string): Promise<MeetingDetail | undefined> {
    const held = this.heldAnswers
    if (held) await new Promise<void>((resolve) => held.set(id, resolve))
    return this.meetings.get(id)
  }

  /** Makes search answers wait until `release(query)` is called, to simulate a slow main process. */
  holdSearchAnswers(): { release(query: string): void } {
    const held = new Map<string, () => void>()
    this.heldSearches = held
    return {
      release: (query) => {
        held.get(query)?.()
        held.delete(query)
      }
    }
  }

  async searchMeetings(query: string, scope?: FolderScope): Promise<SearchHit[]> {
    this.searches.push(query)
    this.searchScopes.push(scope)
    const held = this.heldSearches
    if (held) await new Promise<void>((resolve) => held.set(query, resolve))
    if (this.searchError) throw this.searchError
    return (this.searchAnswers.get(query) ?? []).filter((hit) => this.inScope(hit.meetingId, scope))
  }

  /** Adds a Folder, as the engine would have stored it. */
  saveFolder(name: string): FolderRef {
    const folder = { id: `folder-${++this.nextFolderId}`, name }
    this.folders.set(folder.id, folder)
    return folder
  }

  /** Makes the next Folder commands (create, rename, delete, move) fail, as the engine refuses them. */
  foldersWillThrow(error: unknown): void {
    this.folderFailure = error
  }

  private checkFolderName(name: string, renaming?: string): string {
    const trimmed = name.trim()
    if (trimmed === '') throw new Error('A Folder name cannot be blank')
    const taken = [...this.folders.values()].find(
      (f) => f.id !== renaming && f.name.toLowerCase() === trimmed.toLowerCase()
    )
    if (taken) throw new Error(`There is already a Folder named “${taken.name}”`)
    return trimmed
  }

  async listFolders(): Promise<Folder[]> {
    const meetings = [...this.meetings.values()]
    return (
      [...this.folders.values()]
        .map((folder) => ({
          ...folder,
          meetingCount: meetings.filter((m) => m.folder?.id === folder.id).length
        }))
        // Like the engine: reading order, case and accents aside.
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
        )
    )
  }

  async createFolder(name: string): Promise<Folder> {
    if (this.folderFailure !== undefined) throw this.folderFailure
    return { ...this.saveFolder(this.checkFolderName(name)), meetingCount: 0 }
  }

  /** Like the engine: the new name shows on the Folder's Meetings too. */
  async renameFolder(id: string, name: string): Promise<void> {
    if (this.folderFailure !== undefined) throw this.folderFailure
    const folder = this.folders.get(id)
    if (!folder) throw new Error(`Folder not found: ${id}`)
    folder.name = this.checkFolderName(name, id)
    for (const meeting of this.meetings.values()) {
      if (meeting.folder?.id === id) this.save({ ...meeting, folder: { ...folder } })
    }
  }

  /** Like the engine: its Meetings stay, in no Folder. */
  async deleteFolder(id: string): Promise<void> {
    if (this.folderFailure !== undefined) throw this.folderFailure
    this.folders.delete(id)
    for (const meeting of this.meetings.values()) {
      if (meeting.folder?.id === id) this.save({ ...meeting, folder: null })
    }
  }

  async moveMeeting(meetingId: string, folderId: string | null): Promise<void> {
    if (this.folderFailure !== undefined) throw this.folderFailure
    const meeting = this.meetings.get(meetingId)
    if (!meeting) throw new Error(`Meeting not found: ${meetingId}`)
    const folder = folderId === null ? null : this.folders.get(folderId)
    if (folder === undefined) throw new Error(`Folder not found: ${folderId}`)
    this.moves.push({ meetingId, folderId })
    this.save({ ...meeting, folder: folder && { ...folder } })
  }

  /** Like the engine: forgets the Meeting, in the Trash or not, and announces "meeting-deleted". */
  deleteMeeting(id: string): Promise<void> {
    return this.nextDelete(id)
  }

  /** Puts a Meeting straight in the Trash, as if the User had moved it there at `trashedAt`. */
  saveTrashed(meeting: MeetingDetail, trashedAt: string): void {
    this.meetings.delete(meeting.id)
    this.trash.set(meeting.id, { meeting, trashedAt })
  }

  trashWillThrow(error: unknown): void {
    this.trashFailure = error
  }

  restoreWillThrow(error: unknown): void {
    this.restoreFailure = error
  }

  emptyTrashWillThrow(error: unknown): void {
    this.emptyTrashFailure = error
  }

  /** Like the engine: moves it to the Trash at `trashTime` and announces "meeting-trashed". */
  async trashMeeting(id: string): Promise<void> {
    if (this.trashFailure !== undefined) throw this.trashFailure
    const meeting = this.meetings.get(id)
    this.trashed.push(id)
    if (!meeting) return
    this.saveTrashed(meeting, this.trashTime)
    this.emit({ type: 'meeting-trashed', meetingId: id })
  }

  /** Like the engine: brings it back and announces "meeting-restored". */
  async restoreMeeting(id: string): Promise<void> {
    if (this.restoreFailure !== undefined) throw this.restoreFailure
    const entry = this.trash.get(id)
    this.restored.push(id)
    if (!entry) return
    this.trash.delete(id)
    this.save(entry.meeting)
    this.emit({ type: 'meeting-restored', meetingId: id })
  }

  async listTrash(): Promise<TrashedMeeting[]> {
    return [...this.trash.values()]
      .sort((a, b) => b.trashedAt.localeCompare(a.trashedAt))
      .map(({ meeting, trashedAt }) => {
        const { finalTranscript: _t, speakers: _s, summary: _m, userNotes: _n, ...rest } = meeting
        return {
          ...rest,
          trashedAt,
          purgeAt: new Date(Date.parse(trashedAt) + 30 * 24 * 60 * 60 * 1000).toISOString()
        }
      })
  }

  /** Like the engine: deletes each Meeting in the Trash, announcing "meeting-deleted" for each. */
  async emptyTrash(): Promise<void> {
    if (this.emptyTrashFailure !== undefined) throw this.emptyTrashFailure
    this.emptiedTrash++
    for (const id of [...this.trash.keys()]) await this.nextDelete(id)
  }

  importAudioFiles(): Promise<ImportResult> {
    return this.nextImport()
  }

  async regenerateSummary(id: string): Promise<void> {
    if (this.regenerateFailure !== undefined) throw this.regenerateFailure
    this.regenerateRequests.push(id)
  }

  /** Like the engine: refuses "custom" while the custom instructions are blank. */
  async setSummaryTemplate(meetingId: string, template: SummaryTemplateId): Promise<void> {
    if (this.summaryTemplateFailure !== undefined) throw this.summaryTemplateFailure
    if (template === 'custom' && this.settings.customSummaryInstructions === '') {
      throw new Error('Write your custom instructions in Settings › Summary first')
    }
    const meeting = this.meetings.get(meetingId)
    if (!meeting) throw new Error(`Meeting not found: ${meetingId}`)
    this.summaryTemplateChanges.push({ meetingId, template })
    this.meetings.set(meetingId, { ...meeting, summaryTemplate: template })
  }

  /** Makes the next template picks fail, as when the engine refuses one. */
  summaryTemplateWillThrow(error: unknown): void {
    this.summaryTemplateFailure = error
  }

  /** Like the engine: the Meeting moves to transcribing and "meeting-stage-changed" says so. */
  async finishMeeting(id: string): Promise<void> {
    if (this.finishFailure !== undefined) throw this.finishFailure
    this.finishRequests.push(id)
    const meeting = this.meetings.get(id)
    if (!meeting) throw new Error(`Meeting not found: ${id}`)
    this.save({ ...meeting, stage: 'transcribing', failureReason: null })
    this.emit({ type: 'meeting-stage-changed', meetingId: id, stage: 'transcribing' })
  }

  /** Like the engine: the Meeting moves to transcribing and "meeting-stage-changed" says so. */
  async retranscribeMeeting(id: string): Promise<void> {
    if (this.retranscribeFailure !== undefined) throw this.retranscribeFailure
    this.retranscribeRequests.push(id)
    const meeting = this.meetings.get(id)
    if (!meeting) throw new Error(`Meeting not found: ${id}`)
    this.save({ ...meeting, stage: 'transcribing', failureReason: null })
    this.emit({ type: 'meeting-stage-changed', meetingId: id, stage: 'transcribing' })
  }

  async renameMeeting(id: string, title: string): Promise<void> {
    if (this.renameFailure !== undefined) throw this.renameFailure
    const meeting = this.meetings.get(id)
    if (!meeting) throw new Error(`Meeting not found: ${id}`)
    this.save({ ...meeting, title: title.trim() })
  }

  exportMeeting(id: string): Promise<string | null> {
    return this.nextExport(id)
  }

  async copyMeetingText(meetingId: string, part: CopyablePart): Promise<void> {
    if (this.copyFailure !== undefined) throw this.copyFailure
    this.clipboard.push({ meetingId, part })
  }

  async copyMeetingsAsContext(meetingIds: string[]): Promise<ContextCopy> {
    if (this.contextCopyFailure !== undefined) throw this.contextCopyFailure
    this.contextCopies.push(meetingIds)
    return { ...this.nextContext, meetingCount: new Set(meetingIds).size }
  }

  async getExportSettings(): Promise<ExportSettings> {
    return this.exportSettings
  }

  async setExportSettings(settings: ExportSettings): Promise<void> {
    if (this.settingsFailure !== undefined) throw this.settingsFailure
    this.exportSettings = settings
  }

  async chooseExportFolder(): Promise<string | null> {
    return this.nextFolder
  }

  async getSettings(): Promise<SettingsState> {
    return { ...this.settings }
  }

  async updateSettings(changes: Partial<Settings>): Promise<SettingsState> {
    if (this.updateSettingsFailure !== undefined) throw this.updateSettingsFailure
    this.settingsChanges.push(changes)
    this.settings = { ...this.settings, ...changes }
    if (this.callDetectionStatus.watcher.state !== 'unavailable') {
      const watcher = this.settings.offerToRecordCalls
        ? ({ state: 'running' } as const)
        : ({ state: 'off' } as const)
      this.callDetectionStatus = { ...this.callDetectionStatus, watcher }
    }
    return { ...this.settings }
  }

  async getCallDetectionStatus(): Promise<CallDetectionStatus> {
    return this.callDetectionStatus
  }

  /** Like the engine: keeps no trace of the key the window could read back, only its status. */
  async saveOpenRouterApiKey(key: string): Promise<SettingsState> {
    if (this.apiKeyFailure !== undefined) throw this.apiKeyFailure
    if (key.trim() === '') throw new Error('The OpenRouter API key cannot be blank')
    this.settings = { ...this.settings, openRouterApiKey: 'saved' }
    return { ...this.settings }
  }

  async removeOpenRouterApiKey(): Promise<SettingsState> {
    this.settings = { ...this.settings, openRouterApiKey: 'missing' }
    return { ...this.settings }
  }

  async saveGroqApiKey(key: string): Promise<SettingsState> {
    if (this.apiKeyFailure !== undefined) throw this.apiKeyFailure
    if (key.trim() === '') throw new Error('The Groq API key cannot be blank')
    this.settings = { ...this.settings, groqApiKey: 'saved' }
    return { ...this.settings }
  }

  async removeGroqApiKey(): Promise<SettingsState> {
    this.settings = { ...this.settings, groqApiKey: 'missing' }
    return { ...this.settings }
  }

  async getShortcut(): Promise<ShortcutStatus> {
    return this.shortcut
  }

  /** Whether the window has the global shortcut paused while it listens for a new one. */
  shortcutPaused = false

  async pauseShortcut(): Promise<void> {
    this.shortcutPaused = true
  }

  async resumeShortcut(): Promise<void> {
    this.shortcutPaused = false
  }

  async changeShortcut(accelerator: string): Promise<ShortcutStatus> {
    this.shortcutChanges.push(accelerator)
    this.shortcut = this.shortcutAnswer(accelerator)
    return this.shortcut
  }

  async getMarkShortcut(): Promise<ShortcutStatus> {
    return this.markShortcut
  }

  async changeMarkShortcut(accelerator: string): Promise<ShortcutStatus> {
    this.markShortcutChanges.push(accelerator)
    this.markShortcut = this.markShortcutAnswer(accelerator)
    return this.markShortcut
  }

  /** Like the engine: the line goes at the end of the notes, and "moment-marked" says so. */
  async markMoment(meetingId: string): Promise<{ atMs: number; line: string }> {
    if (this.markFailure !== undefined) throw this.markFailure
    this.marks.push(meetingId)
    const meeting = this.meetings.get(meetingId)
    if (!meeting) throw new Error(`The Meeting ${meetingId} is not being recorded`)
    const atMs = this.nextMarkAtMs
    const seconds = Math.floor(atMs / 1000)
    const line = `★ Marked at ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    const notes = meeting.userNotes
    this.save({
      ...meeting,
      userNotes: notes === '' || notes.endsWith('\n') ? notes + line : `${notes}\n${line}`
    })
    this.emit({ type: 'moment-marked', meetingId, atMs, line })
    return { atMs, line }
  }

  async getFloatingWindowMode(): Promise<FloatingWindowMode> {
    return this.floatingMode
  }

  async setFloatingWindowMode(mode: FloatingWindowMode): Promise<void> {
    this.floatingModeChanges.push(mode)
    this.floatingMode = mode
  }

  async setFloatingWindowExpanded(expanded: boolean): Promise<void> {
    this.floatingExpansions.push(expanded)
  }

  async openSettings(): Promise<void> {
    this.openSettingsCount++
  }

  /** The System Settings panes the User asked to open, in order. */
  /** The assistant configuration the main process builds. */
  readonly assistantConfig = JSON.stringify(
    {
      mcpServers: {
        'meeting-copilot': {
          command: '/Applications/Meeting Copilot.app/Contents/MacOS/Meeting Copilot',
          args: [
            '/Applications/Meeting Copilot.app/Contents/Resources/app.asar/out/main/mcp-server.js'
          ],
          env: { ELECTRON_RUN_AS_NODE: '1' }
        }
      }
    },
    null,
    2
  )
  /** Why it would stop working, as the main process says; null when it won't. */
  assistantConfigWarning: string | null = null
  /** How many times the User copied it. */
  assistantConfigCopies = 0
  private assistantConfigFailure: unknown
  private copyAssistantConfigFailure: unknown

  assistantConfigWillThrow(error: unknown): void {
    this.assistantConfigFailure = error
  }

  copyAssistantConfigWillThrow(error: unknown): void {
    this.copyAssistantConfigFailure = error
  }

  async getAssistantConfig(): Promise<AssistantConfig> {
    if (this.assistantConfigFailure !== undefined) throw this.assistantConfigFailure
    return { snippet: this.assistantConfig, warning: this.assistantConfigWarning }
  }

  async copyAssistantConfig(): Promise<void> {
    if (this.copyAssistantConfigFailure !== undefined) throw this.copyAssistantConfigFailure
    this.assistantConfigCopies++
  }

  readonly privacySettingsOpened: Channel[] = []
  private privacySettingsFailure: unknown

  /** Makes opening System Settings fail, as when macOS refuses the link. */
  privacySettingsWillThrow(error: unknown): void {
    this.privacySettingsFailure = error
  }

  async openPrivacySettings(channel: Channel): Promise<void> {
    if (this.privacySettingsFailure !== undefined) throw this.privacySettingsFailure
    this.privacySettingsOpened.push(channel)
  }

  /** Like the engine: the name replaces the Speaker's current one on its Segments; blank restores the label. */
  async renameSpeaker(meetingId: string, label: string, name: string): Promise<void> {
    if (this.speakerRenameFailure !== undefined) throw this.speakerRenameFailure
    const meeting = this.meetings.get(meetingId)
    const speaker = meeting?.speakers.find((s) => s.label === label)
    if (!meeting || !speaker) throw new Error(`This Meeting has no "${label}"`)
    const newName = name.trim() || label
    this.save({
      ...meeting,
      speakers: meeting.speakers.map((s) => (s.label === label ? { label, name: newName } : s)),
      finalTranscript: meeting.finalTranscript.map((segment) =>
        segment.speaker === speaker.name ? { ...segment, speaker: newName } : segment
      )
    })
  }

  /** Like the engine: the Action Items with that text are checked off, or opened again. */
  async setActionItemDone(meetingId: string, text: string, done: boolean): Promise<void> {
    if (this.actionItemFailure !== undefined) throw this.actionItemFailure
    const meeting = this.meetings.get(meetingId)
    if (!meeting?.summary) throw new Error('This Meeting has no Summary')
    this.actionItemChanges.push({ meetingId, text, done })
    this.save({
      ...meeting,
      summary: {
        ...meeting.summary,
        actionItems: meeting.summary.actionItems.map((item) =>
          item.text === text ? { ...item, done } : item
        )
      }
    })
  }

  /** Every participants list the window saved, in order. */
  readonly participantsSaves: { meetingId: string; names: string[] }[] = []
  private participantsFailure: unknown
  /** Every name suggestion the User dismissed, in order. */
  readonly dismissedSuggestions: { meetingId: string; label: string; name: string }[] = []
  private suggestionFailure: unknown

  /** Makes the next participants saves fail, as the engine refuses them. */
  participantsWillThrow(error: unknown): void {
    this.participantsFailure = error
  }

  /** Makes accepting or dismissing name suggestions fail. */
  nameSuggestionsWillThrow(error: unknown): void {
    this.suggestionFailure = error
  }

  /** Like the engine: trimmed, blanks and repeats (ignoring case) dropped. */
  async setParticipants(meetingId: string, names: string[]): Promise<string[]> {
    if (this.participantsFailure !== undefined) throw this.participantsFailure
    const meeting = this.meetings.get(meetingId)
    if (!meeting) throw new Error(`Meeting not found: ${meetingId}`)
    const kept: string[] = []
    for (const name of names.map((n) => n.trim())) {
      if (name && !kept.some((k) => k.toLowerCase() === name.toLowerCase())) kept.push(name)
    }
    this.participantsSaves.push({ meetingId, names })
    this.save({ ...meeting, participants: kept })
    return kept
  }

  /** Like the engine: a rename, the name listed as a participant, its suggestion gone. */
  async acceptNameSuggestion(meetingId: string, label: string, name: string): Promise<void> {
    if (this.suggestionFailure !== undefined) throw this.suggestionFailure
    await this.renameSpeaker(meetingId, label, name)
    const meeting = this.meetings.get(meetingId)!
    this.save({
      ...meeting,
      participants: meeting.participants.includes(name)
        ? meeting.participants
        : [...meeting.participants, name],
      nameSuggestions: meeting.nameSuggestions.filter((s) => s.label !== label)
    })
  }

  /** Like the engine: the suggestion is gone. */
  async dismissNameSuggestion(meetingId: string, label: string, name: string): Promise<void> {
    if (this.suggestionFailure !== undefined) throw this.suggestionFailure
    const meeting = this.meetings.get(meetingId)
    if (!meeting) throw new Error(`Meeting not found: ${meetingId}`)
    this.dismissedSuggestions.push({ meetingId, label, name })
    this.save({
      ...meeting,
      nameSuggestions: meeting.nameSuggestions.filter(
        (s) => !(s.label === label && s.name === name)
      )
    })
  }

  /** Like the engine: the notes replace the Meeting's, as typed. */
  async setUserNotes(meetingId: string, notes: string): Promise<void> {
    const held = this.heldNotesSaves
    if (held) {
      await new Promise<void>((resolve, reject) =>
        held.push({ settle: (error) => (error === undefined ? resolve() : reject(error)) })
      )
    }
    if (this.userNotesFailure !== undefined) throw this.userNotesFailure
    this.userNotesSaves.push({ meetingId, notes })
    const meeting = this.meetings.get(meetingId)
    if (!meeting) throw new Error(`Meeting not found: ${meetingId}`)
    this.save({ ...meeting, userNotes: notes.trim() === '' ? '' : notes })
  }

  /** Like the engine: the Meeting moves to transcribing and "meeting-stage-changed" says so. */
  async stopMeeting(meetingId: string): Promise<void> {
    if (this.stopFailure !== undefined) throw this.stopFailure
    this.stopRequests.push(meetingId)
    const meeting = this.meetings.get(meetingId)
    if (meeting) this.save({ ...meeting, stage: 'transcribing' })
    this.emit({ type: 'meeting-stage-changed', meetingId, stage: 'transcribing' })
  }

  async getProvisionalTranscript(meetingId: string): Promise<Segment[]> {
    return this.provisionalTranscripts.get(meetingId) ?? []
  }

  private readonly pendingNavigation: Navigation[] = []
  private readonly navigationListeners = new Set<(navigation: Navigation) => void>()

  /** Asks the window to go somewhere, as the main process does; held until it subscribes. */
  navigate(navigation: Navigation): void {
    if (this.navigationListeners.size === 0) this.pendingNavigation.push(navigation)
    for (const listener of this.navigationListeners) listener(navigation)
  }

  onNavigate(listener: (navigation: Navigation) => void): () => void {
    this.navigationListeners.add(listener)
    for (const navigation of this.pendingNavigation.splice(0)) listener(navigation)
    return () => this.navigationListeners.delete(listener)
  }

  onEngineEvent(listener: (event: EngineEvent) => void): () => void {
    this.listeners.add(listener)
    this.subscriptionCount++
    return () => this.listeners.delete(listener)
  }

  /** What the first-run window sees: by default whisper-server and every model installed. */
  setup: SetupStatus = {
    whisperServer: { installed: true, path: '/opt/homebrew/bin/whisper-server' },
    models: [aModel({ file: 'ggml-silero-v6.2.0.bin', bytes: 885_098 })],
    ready: true
  }
  private readonly setupListeners = new Set<(progress: DownloadProgress) => void>()
  /** How many times the User asked to download the models. */
  downloadRequests = 0
  private download: { resolve(): void; reject(error: unknown): void } | undefined

  async getSetupStatus(): Promise<SetupStatus> {
    return structuredClone(this.setup)
  }

  /** Waits until the test calls `finishDownload` or `failDownload`, sending progress meanwhile. */
  async downloadModels(): Promise<SetupStatus> {
    this.downloadRequests++
    await new Promise<void>((resolve, reject) => (this.download = { resolve, reject }))
    return this.getSetupStatus()
  }

  /** Sends a progress update to the window, as the main process does while downloading. */
  sendSetupProgress(progress: DownloadProgress): void {
    for (const listener of this.setupListeners) listener(progress)
  }

  /** Ends the download: every model is now installed. */
  finishDownload(): void {
    this.setup = {
      ...this.setup,
      models: this.setup.models.map((model) => ({ ...model, installed: true })),
      ready: this.setup.whisperServer.installed
    }
    this.download?.resolve()
  }

  failDownload(error: unknown): void {
    this.download?.reject(error)
  }

  onSetupProgress(listener: (progress: DownloadProgress) => void): () => void {
    this.setupListeners.add(listener)
    return () => this.setupListeners.delete(listener)
  }
}

/** A model of the manifest, installed unless said otherwise. */
export function aModel(overrides: Partial<ModelStatus> = {}): ModelStatus {
  return {
    file: 'model.bin',
    url: 'https://example.com/model.bin',
    bytes: 1_000_000,
    sha256: '0'.repeat(64),
    installed: true,
    ...overrides
  }
}

/** A known Whisper model as Settings list it: installed and not the default unless given. */
export function aTranscriptionModel(
  overrides: Partial<TranscriptionModel> = {}
): TranscriptionModel {
  const file = overrides.file ?? 'ggml-large-v3-turbo-q5_0.bin'
  return {
    file,
    name: 'Large v3 Turbo (q5_0)',
    sizeMb: 547,
    memoryMb: 820,
    werPercent: 5,
    realTimeFactor: 0.046,
    installed: true,
    default: false,
    downloadCommand: `npm run setup:models -- --whisper ${file}`,
    ...overrides
  }
}

let count = 0

/**
 * A Meeting with sensible defaults; override what the test cares about. Unless given, its
 * Speakers are the ones its Final Transcript names, unrenamed, except "Me", which the engine
 * never lists (the User is not renamed).
 */
export function aMeeting(overrides: Partial<MeetingDetail> = {}): MeetingDetail {
  count++
  const named = (overrides.finalTranscript ?? []).flatMap((s) =>
    s.speaker && s.speaker !== 'Me' ? [s.speaker] : []
  )
  return {
    speakers: [...new Set(named)].map((label) => ({ label, name: label })),
    id: `meeting-${count}`,
    source: 'imported',
    stage: 'ready',
    failureReason: null,
    title: null,
    createdAt: new Date(Date.UTC(2026, 11, count)).toISOString(),
    durationMs: 60_000,
    mainLanguage: 'portuguese',
    summaryFailureReason: null,
    audioKeptAt: null,
    folder: null,
    finalTranscript: [],
    summary: null,
    userNotes: '',
    summaryTemplate: null,
    participants: [],
    nameSuggestions: [],
    ...overrides
  }
}

/** A search hit on one of the Meeting's Segments. */
export function aSegmentHit(
  meeting: MeetingDetail,
  segmentId: number,
  excerpt: SearchHit['excerpt']
): SearchHit {
  const segment = meeting.finalTranscript.find((s) => s.id === segmentId)
  return {
    meetingId: meeting.id,
    meetingTitle: meeting.title,
    meetingCreatedAt: meeting.createdAt,
    match: { source: 'segment', segmentId, startMs: segment?.startMs ?? 0 },
    excerpt
  }
}
