// Contract between the renderer and the main process. The bridge only forwards
// calls and events to the Meeting engine; it holds no domain logic.
import type {
  Answer,
  Channel,
  ContextCopy,
  CopyablePart,
  EngineEvent,
  ExportSettings,
  FloatingWindowMode,
  MarkedMoment,
  Folder,
  FolderScope,
  Meeting,
  MeetingDetail,
  MeetingListItem,
  SearchHit,
  Segment,
  Settings,
  SettingsState,
  SummaryTemplateId,
  TrashedMeeting
} from '../engine/types'
import type { DeepLinkRefusal } from '../engine/deep-link'
import type { DownloadProgress, SetupStatus } from '../setup/types'

/**
 * Where, in System Settings › Privacy & Security, the User allows Meeting Copilot to record each
 * Channel: the pane `openPrivacySettings` opens and the warnings and the Settings window name.
 */
export const PRIVACY_PANE: Record<Channel, string> = {
  microphone: 'Privacy & Security › Microphone',
  system: 'Privacy & Security › Screen & System Audio Recording › System Audio Recording Only'
}

export const IpcChannel = {
  listMeetings: 'meetings:list',
  getMeeting: 'meetings:get',
  searchMeetings: 'meetings:search',
  askMeetings: 'meetings:ask',
  moveMeeting: 'meetings:move',
  listFolders: 'folders:list',
  createFolder: 'folders:create',
  renameFolder: 'folders:rename',
  deleteFolder: 'folders:delete',
  deleteMeeting: 'meetings:delete',
  trashMeeting: 'meetings:trash',
  restoreMeeting: 'meetings:restore',
  listTrash: 'trash:list',
  emptyTrash: 'trash:empty',
  finishMeeting: 'meetings:finish',
  retranscribeMeeting: 'meetings:retranscribe',
  importAudioFiles: 'meetings:import-audio-files',
  regenerateSummary: 'meetings:regenerate-summary',
  setSummaryTemplate: 'meetings:set-summary-template',
  renameMeeting: 'meetings:rename',
  exportMeeting: 'meetings:export',
  copyMeetingText: 'meetings:copy-text',
  copyMeetingsAsContext: 'meetings:copy-as-context',
  getExportSettings: 'settings:get-export',
  setExportSettings: 'settings:set-export',
  chooseExportFolder: 'settings:choose-export-folder',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  saveOpenRouterApiKey: 'settings:save-openrouter-api-key',
  removeOpenRouterApiKey: 'settings:remove-openrouter-api-key',
  saveGroqApiKey: 'settings:save-groq-api-key',
  removeGroqApiKey: 'settings:remove-groq-api-key',
  openSettings: 'settings:open-window',
  openPrivacySettings: 'settings:open-privacy-settings',
  getAssistantConfig: 'settings:get-assistant-config',
  copyAssistantConfig: 'settings:copy-assistant-config',
  renameSpeaker: 'meetings:rename-speaker',
  setParticipants: 'meetings:set-participants',
  acceptNameSuggestion: 'meetings:accept-name-suggestion',
  dismissNameSuggestion: 'meetings:dismiss-name-suggestion',
  setUserNotes: 'meetings:set-user-notes',
  setActionItemDone: 'meetings:set-action-item-done',
  stopMeeting: 'meetings:stop',
  getProvisionalTranscript: 'meetings:get-provisional-transcript',
  getCallDetectionStatus: 'settings:get-call-detection-status',
  getShortcut: 'settings:get-shortcut',
  changeShortcut: 'settings:change-shortcut',
  pauseShortcut: 'settings:pause-shortcut',
  resumeShortcut: 'settings:resume-shortcut',
  getMarkShortcut: 'settings:get-mark-shortcut',
  changeMarkShortcut: 'settings:change-mark-shortcut',
  markMoment: 'meetings:mark-moment',
  getFloatingWindowMode: 'floating:get-mode',
  setFloatingWindowMode: 'floating:set-mode',
  setFloatingWindowExpanded: 'floating:set-expanded',
  getSetupStatus: 'setup:get-status',
  downloadModels: 'setup:download-models',
  setupProgress: 'setup:progress',
  showContextMenu: 'menu:show-context-menu',
  confirm: 'dialog:confirm',
  historyCommand: 'history:command',
  navigate: 'window:navigate',
  engineEvent: 'engine:event'
} as const

/** The panes of the Settings window, in its sidebar's order. */
export const SETTINGS_PANES = [
  'general',
  'recording',
  'transcription',
  'summary',
  'calls',
  'assistant'
] as const
export type SettingsPane = (typeof SETTINGS_PANES)[number]

/**
 * Where the main process asks a window to go: the history window to a Meeting (from the menu
 * bar's recent Meetings, or a meetingcopilot:// link with the moment `atMs` of its Transcript),
 * or to say why a link opened none; the Settings window to a pane (a missing permission opens
 * Recording).
 */
export type Navigation =
  | { type: 'meeting'; meetingId: string; atMs?: number }
  | { type: 'link-refused'; reason: DeepLinkRefusal }
  | { type: 'settings-pane'; pane: SettingsPane }

/** The global shortcut that starts and stops a Meeting, and whether it works. */
export interface ShortcutStatus {
  /** As Electron writes it, e.g. "Alt+Command+R". */
  accelerator: string
  /** As macOS menus show it, e.g. "⌥⌘R". */
  label: string
  /** False when another app (or macOS) holds it: pressing it does nothing in this app. */
  registered: boolean
}

/** What Settings shows to connect an assistant (see src/mcp/config.ts). */
export interface AssistantConfig {
  snippet: string
  /** Set when the app runs from a place whose path won't last (its disk image, a temporary copy). */
  warning: string | null
}

/** An app using audio, as the call detection helper names it (helpers count as their app). */
export interface AudioApp {
  bundleId: string
  name: string
}

/** The call detection helper's state. */
export type CallWatcherStatus =
  | { state: 'off' }
  | { state: 'starting' }
  | { state: 'running' }
  /** It can't run here: not built (no swiftc), or this macOS can't tell who uses the mic. */
  | { state: 'unavailable'; reason: string }
  /** It was running and died on its own. */
  | { state: 'failed'; reason: string }

export interface CallDetectionStatus {
  watcher: CallWatcherStatus
  /** Apps seen using the microphone since the helper started, most recent first. */
  recentMicrophoneApps: AudioApp[]
}

/**
 * An item of a native context menu the renderer asks the main process to show. The main process
 * only draws it and answers with the `id` of the item the User chose; what that does is the
 * renderer's decision.
 */
export type ContextMenuItem =
  | { type: 'separator' }
  | {
      type?: 'item'
      /** Answered when chosen; items with a submenu have none. */
      id?: string
      label: string
      enabled?: boolean
      /** Shows a check mark, e.g. the Folder a Meeting is in. */
      checked?: boolean
      /**
       * The SF Symbol shown before the label, e.g. "trash" (`nativeImage.createMenuSymbol`); the
       * item has no icon where macOS can't draw it.
       */
      symbol?: string
      submenu?: ContextMenuItem[]
    }

/** A question the main process asks as a native sheet on the window, e.g. before a delete. */
export interface Confirmation {
  message: string
  detail: string
  /** The label of the button that goes ahead, e.g. "Delete Meeting". */
  confirm: string
}

/**
 * What the app menu asks the history window to do (Settings… opens its window directly): File ›
 * Import Audio…, New Folder, Copy Meeting as Context (the Meeting shown) and Copy Meetings as
 * Context… (pick several); Edit › Search Meetings; View › Command Bar and the detail's tabs.
 */
export type HistoryCommand =
  | 'import-audio'
  | 'new-folder'
  | 'copy-as-context'
  | 'copy-meeting-as-context'
  | 'find'
  | 'command-bar'
  | 'show-summary'
  | 'show-notes'
  | 'show-transcript'

export interface ImportResult {
  imported: Meeting[]
  /** Files the engine refused, with the reason. */
  failed: { filePath: string; reason: string }[]
}

export interface MeetingCopilotApi {
  /**
   * All Meetings, or those in one Folder (or in none) when given a scope, each with a one-line
   * Summary preview and its Speakers for the Meeting list.
   */
  listMeetings(scope?: FolderScope): Promise<MeetingListItem[]>
  getMeeting(id: string): Promise<MeetingDetail | undefined>
  /** Searches all Meetings, or those in one Folder (or in none) when given a scope. */
  searchMeetings(query: string, scope?: FolderScope): Promise<SearchHit[]>
  /**
   * Answers a Question from the Segments of the recent Meetings (inside the vector retention
   * window), all of them or those in one Folder (or in none). Rejects with a reason the User can
   * read, e.g. no OpenRouter API key. Nothing is stored.
   */
  askMeetings(question: string, scope?: FolderScope): Promise<Answer>
  listFolders(): Promise<Folder[]>
  /** The engine refuses a blank name or one another Folder has. */
  createFolder(name: string): Promise<Folder>
  renameFolder(id: string, name: string): Promise<void>
  /** Its Meetings stay, in no Folder. */
  deleteFolder(id: string): Promise<void>
  /** Puts the Meeting in the Folder, or in none for null. */
  moveMeeting(meetingId: string, folderId: string | null): Promise<void>
  /** Delete Now: deletes the Meeting for good, in the Trash or not. */
  deleteMeeting(id: string): Promise<void>
  /**
   * Delete: moves the Meeting to the Trash for 30 days. Refused for one being recorded or
   * processed (delete it now instead).
   */
  trashMeeting(id: string): Promise<void>
  /** Takes the Meeting out of the Trash, as it was. */
  restoreMeeting(id: string): Promise<void>
  /** The Meetings in the Trash, the last one moved there first. */
  listTrash(): Promise<TrashedMeeting[]>
  /** Deletes every Meeting in the Trash for good. */
  emptyTrash(): Promise<void>
  /**
   * Finishes an interrupted Meeting from the audio saved so far; also retries a recorded
   * Meeting whose Final Transcript failed. Progress arrives as engine events.
   */
  finishMeeting(id: string): Promise<void>
  /**
   * Transcribes a ready recorded Meeting again from its kept audio, with the current
   * transcription model; refused when its audio was not kept. Progress arrives as engine events.
   */
  retranscribeMeeting(id: string): Promise<void>
  /** Asks the User to pick audio files and imports each one. */
  importAudioFiles(): Promise<ImportResult>
  /** Generates the Meeting's Summary again; progress arrives as engine events. */
  regenerateSummary(id: string): Promise<void>
  /**
   * Picks the Summary template of the Meeting's next Summary; the engine refuses an unknown one,
   * and "custom" while the custom instructions in Settings are blank.
   */
  setSummaryTemplate(meetingId: string, template: SummaryTemplateId): Promise<void>
  /** Sets the title the User chose; the engine refuses a blank one. */
  renameMeeting(id: string, title: string): Promise<void>
  /**
   * Asks the User where to save the Meeting's Markdown (suggesting a name from its date and
   * title) and writes it there. Resolves with the file path, or null when the User cancels.
   */
  exportMeeting(id: string): Promise<string | null>
  /** Puts the Meeting's Summary or Final Transcript, as Markdown, on the clipboard. */
  copyMeetingText(id: string, part: CopyablePart): Promise<void>
  /**
   * Puts the Meetings on the clipboard as one Markdown document for an assistant, within the
   * context token budget in Settings; resolves with how it fit.
   */
  copyMeetingsAsContext(meetingIds: string[]): Promise<ContextCopy>
  getExportSettings(): Promise<ExportSettings>
  /** The engine refuses to turn auto-export on without an absolute folder. */
  setExportSettings(settings: ExportSettings): Promise<void>
  /** Asks the User to pick a folder; resolves with its path, or null when the User cancels. */
  chooseExportFolder(): Promise<string | null>
  getSettings(): Promise<SettingsState>
  /** Changes some Settings; the engine refuses invalid values (e.g. a remote Ollama URL). */
  updateSettings(changes: Partial<Settings>): Promise<SettingsState>
  /** Saves the key encrypted in the main process; it never comes back to the renderer. */
  saveOpenRouterApiKey(key: string): Promise<SettingsState>
  removeOpenRouterApiKey(): Promise<SettingsState>
  /** Saves the Groq API key encrypted (macOS Keychain); only its status comes back. */
  saveGroqApiKey(key: string): Promise<SettingsState>
  removeGroqApiKey(): Promise<SettingsState>
  /** Opens the Settings window, or focuses it if it is already open. */
  openSettings(): Promise<void>
  /** Opens the System Settings pane where the User allows recording `channel` (PRIVACY_PANE). */
  openPrivacySettings(channel: Channel): Promise<void>
  /**
   * The JSON to paste into an assistant's MCP configuration (e.g. Claude Desktop's) so it can
   * start the app's read-only MCP server, and why it would stop working, if it would.
   */
  getAssistantConfig(): Promise<AssistantConfig>
  /** Puts that JSON on the clipboard. */
  copyAssistantConfig(): Promise<void>
  /**
   * Whether call detection's helper runs (or why it can't), and the apps it saw using the
   * microphone, so the User can add one to the call apps.
   */
  getCallDetectionStatus(): Promise<CallDetectionStatus>
  /** The global shortcut that starts and stops a Meeting, and whether it works. */
  getShortcut(): Promise<ShortcutStatus>
  /**
   * Makes `accelerator` (e.g. "Shift+Command+K") the global shortcut once it is registered.
   * Rejects with a reason the User can read when it is not a shortcut or another app holds it;
   * the old one then stays.
   */
  changeShortcut(accelerator: string): Promise<ShortcutStatus>
  /**
   * Lets go of the global shortcuts (the recording one and the Mark moment one) while the window
   * listens for a new one, so pressing a current one reaches the window instead of starting a
   * Meeting or marking a moment. `resumeShortcut` (or closing the window) registers them again.
   */
  pauseShortcut(): Promise<void>
  resumeShortcut(): Promise<void>
  /** The global shortcut that marks a moment of the recording Meeting, and whether it works. */
  getMarkShortcut(): Promise<ShortcutStatus>
  /**
   * Makes `accelerator` the Mark moment shortcut once it is registered. Rejects with a reason the
   * User can read (not a shortcut, held by another app, or the recording shortcut).
   */
  changeMarkShortcut(accelerator: string): Promise<ShortcutStatus>
  /**
   * Adds "★ Marked at <time>" to the recording Meeting's User Notes; a "moment-marked" event
   * follows. Rejects when the Meeting is not being recorded.
   */
  markMoment(meetingId: string): Promise<MarkedMoment>
  /** Whether the floating window shows in full or as the pill (remembered between Meetings). */
  getFloatingWindowMode(): Promise<FloatingWindowMode>
  /** Remembers the mode and turns the floating window into it. */
  setFloatingWindowMode(mode: FloatingWindowMode): Promise<void>
  /** Slides the pill's User Notes field out (pointer over it, or typing) or back in. */
  setFloatingWindowExpanded(expanded: boolean): Promise<void>
  /** Names one of the Meeting's Speakers; a blank name gives it its label back. */
  renameSpeaker(meetingId: string, label: string, name: string): Promise<void>
  /**
   * Replaces the Meeting's participants; resolves with the list as kept (trimmed, without blanks
   * or repeats). Rejects for a name the engine refuses.
   */
  setParticipants(meetingId: string, names: string[]): Promise<string[]>
  /** Names the Speaker as suggested (as `renameSpeaker` does) and lists them as a participant. */
  acceptNameSuggestion(meetingId: string, label: string, name: string): Promise<void>
  /** Never suggests this name for this Speaker of the Meeting again. */
  dismissNameSuggestion(meetingId: string, label: string, name: string): Promise<void>
  /** Replaces the Meeting's User Notes, at any stage; blank forgets them. */
  setUserNotes(meetingId: string, notes: string): Promise<void>
  /**
   * Checks the Action Item with this text off (`done` true) or opens it again. Rejects when the
   * Summary no longer has it (regenerated meanwhile).
   */
  setActionItemDone(meetingId: string, text: string, done: boolean): Promise<void>
  /**
   * Stops recording the live Meeting; its Final Transcript and Summary follow in the background,
   * announced as engine events.
   */
  stopMeeting(meetingId: string): Promise<void>
  /** The Provisional Transcript of the Meeting being recorded, so far. */
  getProvisionalTranscript(meetingId: string): Promise<Segment[]>
  /** Whether whisper-server and the models the app needs are installed (the first-run window). */
  getSetupStatus(): Promise<SetupStatus>
  /**
   * Downloads the missing models, each checked against its checksum, and resolves with the new
   * status; rejects with a reason the User can read. Progress arrives through
   * `onSetupProgress`. Closing the window cancels the download.
   */
  downloadModels(): Promise<SetupStatus>
  /** Returns a function that unsubscribes. */
  onSetupProgress(listener: (progress: DownloadProgress) => void): () => void
  /**
   * Shows a native context menu at the pointer; resolves with the `id` of the item the User
   * chose, or null when they dismissed it.
   */
  showContextMenu(items: ContextMenuItem[]): Promise<string | null>
  /** Asks the User to confirm as a native sheet; resolves with whether they went ahead. */
  confirm(confirmation: Confirmation): Promise<boolean>
  /**
   * The app menu's commands for the history window (Import Audio…, New Folder, the command bar,
   * Search Meetings, the detail's tabs…). Returns a function that unsubscribes.
   */
  onHistoryCommand(listener: (command: HistoryCommand) => void): () => void
  /**
   * Where the main process asks this window to go (a Settings pane, a Meeting). One sent while
   * the page still loads waits until it subscribes. Returns a function that unsubscribes.
   */
  onNavigate(listener: (navigation: Navigation) => void): () => void
  /** Returns a function that unsubscribes. */
  onEngineEvent(listener: (event: EngineEvent) => void): () => void
}
