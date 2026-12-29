import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { actionItemKey } from './action-items'
import { AfconvertDecoder, type AudioDecoder } from './audio-decoder'
import { renderContext, renderCopyableText, renderMeetingMarkdown } from './markdown-export'
import {
  CHANNELS,
  LiveRecording,
  readRecordedChannel,
  recordedDurationMs,
  type RecordedChannel
} from './live-recording'
import { KNOWN_CALL_APPS } from './call-apps'
import { nonBlank, settingsFrom, validateSettingsChange } from './settings'
import {
  defaultDiarizationWorkerPath,
  forkDiarizationProcess,
  ProcessDiarizer,
  type Diarizer,
  type StartDiarizationProcess
} from './diarizer'
import { dropEchoes, isEcho } from './echo'
import {
  defaultEmbeddingWorkerPath,
  forkEmbeddingProcess,
  ProcessEmbedder,
  type StartEmbeddingProcess
} from './embedder'
import { fuseHits, nearest, questionHits, segmentTexts, toVectorBlob } from './semantic-search'
import { questionMatchQuery, toMatchQuery } from './search-query'
import {
  answerRequestBody,
  citableSegments,
  parseAnswer,
  QUESTION_MAX_LENGTH,
  type Excerpt
} from './questions'
import { ProvisionalTranscription, type ProvisionalUpdate } from './provisional-transcript'
import type { SpeakerTurn } from './diarization-protocol'
import { summaryPreview } from './meeting-preview'
import { labelSegments } from './speaker-labels'
import { nameableSpeakers, readMeetingDetail, USER_SPEAKER } from './meeting-detail'
import { parseParticipants, withParticipant } from './participants'
import { DATABASE_FILE, Store } from './store'
import { parseSummaryTemplateId, SUMMARY_TEMPLATES, templatePrompt } from './summary-templates'
import {
  assertProviderUsable,
  ChatCompletionsSummaryProvider,
  GROQ_BASE_URL,
  OPENROUTER_BASE_URL,
  providerNameOf,
  requestChatCompletion,
  type SummaryProviderConfig
} from './summary-provider'
import {
  WhisperServerTranscriber,
  type TranscribedSegment,
  type Transcriber,
  type Transcription
} from './transcriber'
import type {
  ApiKeyStatus,
  Answer,
  ContextExport,
  CopyablePart,
  Channel,
  EngineEvent,
  EngineEventListener,
  ExportSettings,
  Folder,
  FloatingWindowMode,
  MarkedMoment,
  FolderScope,
  Meeting,
  MeetingDetail,
  MeetingListItem,
  MeetingMarkdown,
  MeetingPresence,
  MeetingSource,
  MeetingStage,
  NotFoundReason,
  SearchHit,
  Segment,
  Settings,
  SettingsState,
  Speaker,
  SummaryTemplateId,
  TrashedMeeting,
  UnavailableReason
} from './types'
import { canTrash, isDueForPurge, meetingPresence, toTrashedMeeting, TRASH_REFUSED } from './trash'
import {
  DEFAULT_GLOBAL_SHORTCUT,
  DEFAULT_MARK_SHORTCUT,
  normalizeShortcut,
  shortcutSymbols
} from './shortcut'
import { markedMomentLine, withLineAdded } from './marked-moments'
import { vocabularyPrompt } from './vocabulary'
import { defaultWhisperServerPath } from './whisper-server-path'
import { ServerRegistry } from './server-registry'
import { downloadCommand, KNOWN_MODEL_FILES, listTranscriptionModels } from './transcription-models'

export const IMPORTABLE_EXTENSIONS = ['.mp3', '.m4a', '.wav'] as const

/**
 * Encrypts secrets (the OpenRouter and Groq API keys) before the engine stores them. The app uses
 * Electron's safeStorage, whose key lives in the macOS Keychain; tests use a fake.
 */
export interface SecretEncryptor {
  /** False when this machine cannot encrypt (e.g. no Keychain): secrets are then never saved. */
  isAvailable(): Promise<boolean>
  encrypt(plainText: string): Promise<Uint8Array>
  decrypt(encrypted: Uint8Array): Promise<string>
}

/** A provider's API key: its name in the store's secrets, and how the User knows it. */
interface ApiKeySecret {
  secret: string
  /** e.g. "OpenRouter". */
  label: string
  /** The environment variable that stands in for it, e.g. "OPENROUTER_API_KEY". */
  variable: string
}

const OPENROUTER_API_KEY: ApiKeySecret = {
  secret: 'openrouter-api-key',
  label: 'OpenRouter',
  variable: 'OPENROUTER_API_KEY'
}
const GROQ_API_KEY: ApiKeySecret = {
  secret: 'groq-api-key',
  label: 'Groq',
  variable: 'GROQ_API_KEY'
}

export interface MeetingEngineOptions {
  /** Folder for the SQLite database and audio (live recordings in `audio/`). */
  dataDir: string
  transcription: {
    /** The Whisper model used while the User has picked none in Settings. */
    modelPath: string
    /**
     * Where the Whisper models the User can pick are (see `listTranscriptionModels`). Defaults
     * to the folder of `modelPath`.
     */
    modelsDir?: string
    vadModelPath?: string
    /** Defaults to WHISPER_SERVER_PATH, then Homebrew's install location, then PATH. */
    whisperServerPath?: string
    /** How long whisper-server stays up with no work. Default: 3 minutes. */
    idleTimeoutMs?: number
  }
  /** How Summaries reach their provider; which provider and model is up to Settings. */
  summary?: {
    /** OpenRouter's API. Default: https://openrouter.ai/api/v1; tests point it at a fake server. */
    openRouterBaseUrl?: string
    /**
     * The OpenRouter API key used while none is saved in Settings: OPENROUTER_API_KEY in
     * development and tests.
     */
    environmentApiKey?: string
    /** Groq's API. Default: https://api.groq.com/openai/v1; tests point it at a fake server. */
    groqBaseUrl?: string
    /** The Groq API key used while none is saved in Settings: GROQ_API_KEY in development. */
    environmentGroqApiKey?: string
    /** How long to wait for the provider's answer. Default: 2 minutes. */
    timeoutMs?: number
  }
  /** What time it is; defaults to the system clock. Tests pass a fixed one. */
  clock?: () => Date
  /**
   * How often kept audio is checked against the audio retention Setting while the engine runs
   * (it is also checked when the engine starts and when the Setting changes). Default: hourly.
   */
  audioRetentionCheckIntervalMs?: number
  /** Without one, the API key cannot be saved and only `summary.environmentApiKey` works. */
  secretEncryptor?: SecretEncryptor
  /**
   * Speaker separation (sherpa-onnx diarization in a separate process). Without it, Segments
   * of imported Meetings carry no Speaker and a live Meeting's system audio stays "Others".
   */
  diarization?: DiarizationOptions
  /**
   * Search by meaning (a multilingual embedding model in a separate process). Without it, search
   * matches words only.
   */
  embedding?: EmbeddingOptions
}

export interface EmbeddingOptions {
  /** The ONNX model and its Hugging Face tokenizer.json. */
  modelPath: string
  tokenizerPath: string
  /** Stored with each vector: vectors of another model are deleted and the Meetings indexed again. */
  modelName?: string
  /** Text put before a query and before each Segment's text, as the model was trained (e5: "query: "). */
  queryPrefix?: string
  passagePrefix?: string
  /** Tokens the model reads per text. Default 512. */
  maxTokens?: number
  /** How close a Segment must be to a query to be found by meaning (cosine similarity). */
  minSimilarity: number
  /**
   * How close a Segment found by meaning alone must be to a Question to be sent with it; one that
   * shares a word with the Question needs `minSimilarity` (see `questionHits`). Default:
   * `minSimilarity`.
   */
  questionMinSimilarity?: number
  /** Segments before and after each one embedded with it, as context. Default 1. */
  contextSegments?: number
  /** How long the process stays up with no work. Default: 60 s. */
  idleTimeoutMs?: number
  /**
   * How long a search waits for the query's vector before answering by words, and a Question for
   * it and then for indexing under way. Default: 5 s.
   */
  searchTimeoutMs?: number
  /** How long one request may take before the process is stopped as hung. Default: 60 s. */
  requestTimeoutMs?: number
  /** CPU threads the model may use. Default 2: indexing runs in the background. */
  threads?: number
  /** The worker script; defaults to embedding-worker next to the engine. */
  workerPath?: string
  /** How to start the worker; defaults to a Node child process (the app uses a utilityProcess). */
  startProcess?: StartEmbeddingProcess
}

export interface DiarizationOptions {
  /** pyannote segmentation 3.0 (ONNX). */
  segmentationModelPath: string
  /** Speaker-embedding model (ONNX). */
  embeddingModelPath: string
  /** Clustering threshold for an unknown Speaker count; larger means fewer Speakers. Default 0.35. */
  clusteringThreshold?: number
  /** How long separation may take before it is given up. Default: 30 s plus a quarter of the audio's duration. */
  timeBudgetMs?: number
  /** The worker script; defaults to diarization-worker next to the engine. */
  workerPath?: string
  /** How to start the worker; defaults to a Node child process (the app uses a utilityProcess). */
  startProcess?: StartDiarizationProcess
}

/** The Meeting engine's public interface: commands in, events and queries out. */
export interface MeetingEngine {
  /**
   * Creates an imported Meeting from an mp3, m4a or wav file and starts producing its
   * Final Transcript in the background. Resolves with the new Meeting right away; follow
   * its progress through "meeting-stage-changed" events.
   */
  importFile(filePath: string): Promise<Meeting>
  /**
   * Starts recording a live Meeting; only one can record at a time. Feed it with
   * `appendAudio` and end it with `stopMeeting`.
   */
  startMeeting(): Promise<Meeting>
  /**
   * Appends 16 kHz mono 16-bit PCM samples to a Channel of the recording Meeting. They are on
   * disk, in a valid WAV file per Channel, when this returns. Emits "channel-silent" when a
   * Channel delivers only zeros for a few seconds. In the background, each Channel's audio is
   * cut at pauses into short pieces that are transcribed into the Provisional Transcript,
   * announced in "provisional-segments" events.
   */
  appendAudio(meetingId: string, channel: Channel, samples: Int16Array): void
  /**
   * The Provisional Transcript of a live Meeting so far (Speaker "Me" or "Others", in time
   * order), e.g. for a window opened in the middle of the Meeting. Empty once the Final
   * Transcript has replaced it. It is never searched, exported or summarized.
   */
  getProvisionalTranscript(meetingId: string): Segment[]
  /**
   * Stops recording and, in the background, produces the Final Transcript of each Channel
   * (Speaker "Me" for the microphone, "Others" for the system audio, merged in time order),
   * tells the voices on the system audio apart ("Speaker 1", "Speaker 2"…; "Others" where they
   * could not be), deletes the audio (or keeps it, as the audio retention Setting says, and sets
   * `audioKeptAt`) and summarizes. Resolves once the Meeting is transcribing.
   */
  stopMeeting(meetingId: string): Promise<void>
  /**
   * Finishes a live Meeting from the audio saved so far, as `stopMeeting` would have: Final
   * Transcript per Channel, Speaker separation, audio deletion or retention, Summary, title and
   * auto-export.
   * Works for an "interrupted" Meeting (Meeting Copilot quit while it was recording, being
   * transcribed or having its Speakers told apart, in which case it is not transcribed again)
   * and for a live Meeting whose Final Transcript failed (a retry). Resolves once the Meeting is
   * transcribing (or separating Speakers). To discard an interrupted Meeting instead, delete it.
   */
  finishMeeting(meetingId: string): Promise<void>
  /**
   * Transcribes a ready recorded Meeting again from its kept audio, with the current
   * transcription model and Vocabulary, and tells its voices apart again: "transcribing",
   * "separating-speakers", then "ready". Its Final Transcript is replaced; the names the User
   * gave its Speakers move to the voices still heard (the others are dropped); its Summary stays,
   * marked stale, with its evidence moved to the new Segments, until the User regenerates it.
   * If it does not finish, the Meeting is ready as it was, with a `failureReason`.
   * Refused, with a reason, when its audio was not kept (or was deleted since) and when it is
   * not ready. Resolves once it is transcribing.
   */
  retranscribeMeeting(meetingId: string): Promise<void>
  /**
   * Meetings, most recent first: all of them, or only those in a Folder (or in none) when given
   * a scope.
   */
  listMeetings(scope?: FolderScope): Meeting[]
  /**
   * The same Meetings as `listMeetings`, each with a one-line preview of its Summary and its
   * Speakers, for the history's Meeting list.
   */
  listMeetingItems(scope?: FolderScope): MeetingListItem[]
  getMeeting(id: string): MeetingDetail | undefined
  /**
   * Full-text search over Meeting titles, User Notes and Final Transcript Segments, best
   * matches first (titles, then User Notes, then Segments), within a Folder (or the Meetings in
   * none) when given a scope.
   * Accents and case are ignored, and every word typed is matched as a prefix.
   */
  searchMeetings(query: string, scope?: FolderScope): SearchHit[]
  /**
   * The history search: word search (as `searchMeetings`) combined with search by meaning over
   * the Segments of Meetings from the last `vectorRetentionDays` days. Title and User Notes hits
   * come first; Segments follow, those both searches found first (reciprocal rank fusion), and a
   * Segment found only by meaning is marked `byMeaning`. Words only when search by meaning is off,
   * fails, or while a Meeting is recorded or processed (so the embedding model never sits in
   * memory beside the transcription).
   */
  hybridSearch(query: string, scope?: FolderScope): Promise<SearchHit[]>
  /**
   * Answers a Question about the ready Meetings inside the vector retention window (within the
   * scope). Finds the Segments closest to it as `hybridSearch` does (by meaning, and by any of its
   * words), sends only those, each with its neighbors, plus each Meeting's title and date, to the
   * Summary provider of the Settings, and keeps only the claims that cite Segments it sent. When
   * no Meeting is in the window, nothing is close enough (then nothing is sent) or no claim is
   * left, the Answer says it found nothing. Nothing is stored. Rejects a blank Question, a missing
   * OpenRouter API key and a provider failure, with a reason the User can read.
   */
  askMeetings(question: string, scope?: FolderScope): Promise<Answer>
  /** The User's Folders by name, each with how many Meetings are in it. */
  listFolders(): Folder[]
  /**
   * Creates an empty Folder with the name, trimmed. Throws for a blank name or one another
   * Folder has (ignoring case).
   */
  createFolder(name: string): Folder
  /**
   * Renames a Folder, with the same rules as `createFolder`; its Meetings show and export the
   * new name. Throws for an unknown Folder.
   */
  renameFolder(id: string, name: string): void
  /**
   * Deletes a Folder; its Meetings stay, in no Folder. Does nothing for an unknown Folder.
   */
  deleteFolder(id: string): void
  /**
   * Puts a Meeting in a Folder (out of the one it was in, if any), or in none for null, at any
   * stage. Throws for an unknown Meeting or Folder.
   */
  moveMeeting(meetingId: string, folderId: string | null): void
  /**
   * Sets the Meeting's title, trimmed; search follows it, and later Summaries keep it instead
   * of the generated one. Throws for a blank title or an unknown Meeting.
   */
  renameMeeting(id: string, title: string): void
  /**
   * Names one of the Meeting's Speakers (e.g. "Speaker 2" → "Ana"), trimmed. The transcript
   * and later Summaries use the name; regenerate the Summary to apply it to an existing one.
   * Giving two Speakers the same name makes them read as one person. A blank name gives the
   * Speaker its label back. "Others" can be named too (e.g. the one person on the other side of
   * a call); "Me" cannot. Throws for an unknown Meeting or a label it does not have.
   */
  renameSpeaker(meetingId: string, label: string, name: string): void
  /**
   * Replaces the Meeting's participants (who took part, as the User lists them), at any stage:
   * each name trimmed, blanks dropped, a repeated name (ignoring case and accents) kept once.
   * They are only names the User typed; name suggestions prefer them and take their spelling.
   * Returns the list as kept. Throws for an unknown Meeting, a name over 60 characters or on
   * more than one line, or more than 50 participants.
   */
  setParticipants(meetingId: string, names: string[]): string[]
  /**
   * Accepts a name suggestion: names the Speaker exactly as `renameSpeaker` does, and adds the
   * name to the Meeting's participants when it is not there yet. Throws as `renameSpeaker` does.
   */
  acceptNameSuggestion(meetingId: string, label: string, name: string): void
  /**
   * Dismisses a name suggestion: that name is never suggested for that Speaker of the Meeting
   * again (until the Meeting is transcribed again, which gives its voices new labels); the
   * Speaker's next best name may be. Throws for an unknown Meeting or a label it does not have.
   */
  dismissNameSuggestion(meetingId: string, label: string, name: string): void
  /**
   * Replaces the Meeting's User Notes, kept as typed (blank forgets them), at any stage: while
   * it is recording, interrupted or ready. Saved at once, so they survive a crash; search finds
   * them, the export includes them and the next Summary reads them as context (regenerate the
   * Summary to apply them to an existing one). Throws for an unknown Meeting.
   */
  setUserNotes(meetingId: string, notes: string): void
  /**
   * Checks an Action Item of the Meeting's Summary off (`done` true) or opens it again, the item
   * named by its text. Stored in the Meeting, shown by the export (`- [x]`), Copy as context and
   * the MCP server. A regenerated Summary keeps the state of an item with the same text, ignoring
   * case, accents, punctuation and spacing (see action-items.ts); items it drops are forgotten.
   * Throws for an unknown Meeting (or one in the Trash), one with no Summary, or text its Summary
   * has no Action Item for (e.g. regenerated meanwhile).
   */
  setActionItemDone(meetingId: string, text: string, done: boolean): void
  /**
   * Mark moment: adds "★ Marked at <time>" on a line of its own at the end of the recording
   * Meeting's User Notes, the time being how far its audio has got (the clock of its
   * transcripts), and emits "moment-marked". The next Summary is told to weigh what was said
   * around each mark. Throws for a Meeting that is not being recorded.
   */
  markMoment(meetingId: string): MarkedMoment
  /**
   * Delete in the app: moves the Meeting to the Trash. Nothing reads it any more (lists, search,
   * Ask, Copy as context, export, the MCP server) until it is restored, and the hourly
   * housekeeping deletes it for good `TRASH_RETENTION_DAYS` days later, as `deleteMeeting` does.
   * Its audio, if any, stays on disk meanwhile (still under the audio retention Setting).
   * Refused, with a reason, for a Meeting being recorded or processed (see `canTrash`): delete it
   * now instead. Emits "meeting-trashed"; does nothing for an unknown Meeting or one already in
   * the Trash.
   */
  trashMeeting(id: string): void
  /**
   * Takes the Meeting out of the Trash, as it was: its Folder (none if that Folder was deleted
   * meanwhile), Summary, User Notes and search entries. Emits "meeting-restored"; does nothing
   * for a Meeting that is not in the Trash.
   */
  restoreMeeting(id: string): void
  /** The Meetings in the Trash, the last one moved there first, with when each will be purged. */
  listTrash(): TrashedMeeting[]
  /** Deletes every Meeting in the Trash for good, as `deleteMeeting` does. */
  emptyTrash(): Promise<void>
  /**
   * Whether this ID is a Meeting the app shows, one in the Trash, or none (never existed, or
   * deleted for good): what a link to a Meeting tells the User when it cannot open it.
   */
  meetingPresence(id: string): MeetingPresence
  /**
   * Delete Now: deletes the Meeting for good, in the Trash or not, and everything produced from
   * it: Final Transcript, Summary, search entries (words and meaning) and audio files. Exported
   * Markdown files are the User's and stay. A Meeting still being transcribed or summarized is
   * dropped when its job ends.
   * Emits "meeting-deleted"; does nothing for an unknown Meeting.
   */
  deleteMeeting(id: string): Promise<void>
  /**
   * Generates the Summary of a ready Meeting again (e.g. after "Summary failed"). Resolves
   * once summarizing has started; follow it through "meeting-stage-changed" events.
   */
  regenerateSummary(id: string): Promise<void>
  /**
   * Picks the Summary template the Meeting's next Summary uses (regenerate the Summary to apply
   * it to an existing one). The template only changes the prompt's instructions: the Summary's
   * fields, its evidence check and where it is sent stay the same. Throws for an unknown Meeting
   * or template, and for "custom" while the custom instructions in Settings are blank.
   */
  setSummaryTemplate(meetingId: string, template: SummaryTemplateId): void
  /**
   * The Meeting as Markdown made to be read by an assistant and by the User: YAML front matter
   * (title, date, duration, Speakers, Folder, source, language, ID), then the Summary with the
   * timestamps of its evidence, the User Notes and a compact Final Transcript (a turn per
   * Speaker); and a file name from its date and title. Throws for an unknown Meeting.
   */
  exportMarkdown(id: string): MeetingMarkdown
  /** Writes the Meeting's Markdown to `filePath`, replacing any file there. */
  exportMeeting(id: string, filePath: string): Promise<void>
  /**
   * The Summary or the Final Transcript alone, as Markdown, for the clipboard. Throws when
   * the Meeting has none.
   */
  meetingText(id: string, part: CopyablePart): string
  /**
   * "Copy as context": the Meetings (repeats ignored) as one Markdown document, oldest first,
   * made to fit the context token budget in Settings by leaving out Final Transcripts first,
   * then User Notes, then Summaries, oldest Meetings first. One Meeting gives its exported
   * Markdown when it fits. Throws for no Meetings or an unknown one.
   */
  contextExport(ids: string[]): ContextExport
  /** Whether Meetings are exported automatically after each Summary, and to which folder. */
  getExportSettings(): ExportSettings
  /**
   * Turns auto-export on or off and sets its folder, kept across restarts. While on, every
   * Summary (including a regenerated one) writes the Meeting's Markdown to the folder before
   * the Meeting is announced ready, emitting "meeting-exported" or "meeting-export-failed".
   * Throws when turning it on without an absolute folder.
   */
  setExportSettings(settings: ExportSettings): void
  /**
   * The global shortcut that starts and stops a Meeting, as an Electron accelerator
   * ("Alt+Command+R" until the User changes it). The engine only stores it; registering it
   * with macOS is up to the menu bar.
   */
  getGlobalShortcut(): string
  /**
   * Stores a new global shortcut and returns it as stored (see `normalizeShortcut`). Throws a
   * reason the User can read for one that is not a valid shortcut, keeping the one it had.
   */
  setGlobalShortcut(accelerator: string): string
  /**
   * The global shortcut that marks a moment of the recording Meeting ("Alt+Command+K" until the
   * User changes it). Like the recording shortcut, the engine only stores it.
   */
  getMarkShortcut(): string
  /**
   * Stores a new Mark moment shortcut and returns it as stored. Throws a reason the User can
   * read for an invalid one or the one that starts and stops a Meeting (and `setGlobalShortcut`
   * refuses this one), keeping the one it had.
   */
  setMarkShortcut(accelerator: string): string
  /** Whether the floating window shows in full or as the pill: "full" until the User picks. */
  getFloatingWindowMode(): FloatingWindowMode
  /** Remembers the floating window's mode for the next Meetings. Throws for an unknown mode. */
  setFloatingWindowMode(mode: FloatingWindowMode): void
  /** The User's Settings, with where each API key comes from (never the key itself). */
  getSettings(): SettingsState
  /**
   * Changes some Settings and returns them all. Values are checked first (e.g. the Ollama base
   * URL must be on this Mac) and one invalid value refuses the whole change. The next Summary
   * and the next transcription (the Vocabulary) use them; there is nothing to restart. A lower
   * audio retention deletes, before this returns, kept audio older than it allows.
   */
  updateSettings(changes: Partial<Settings>): SettingsState
  /**
   * Saves the OpenRouter API key, trimmed and encrypted (macOS Keychain); it is never stored in
   * plain text and never returned. Refused when this Mac cannot encrypt it.
   */
  saveOpenRouterApiKey(key: string): Promise<SettingsState>
  /** Forgets the saved API key; the environment one, if any, is used again. */
  removeOpenRouterApiKey(): SettingsState
  /**
   * Saves the Groq API key, trimmed and encrypted (macOS Keychain), as `saveOpenRouterApiKey`
   * does. Groq still gets nothing until `groqZdrConfirmed` is on.
   */
  saveGroqApiKey(key: string): Promise<SettingsState>
  /** Forgets the saved Groq API key; the environment one, if any, is used again. */
  removeGroqApiKey(): SettingsState
  /** Returns a function that unsubscribes. */
  subscribe(listener: EngineEventListener): () => void
  /** Stops the transcriber, waits for in-flight work to settle and closes the store. */
  close(): Promise<void>
}

const DEFAULT_IDLE_TIMEOUT_MS = 3 * 60 * 1000
const DEFAULT_AUDIO_RETENTION_CHECK_INTERVAL_MS = 60 * 60 * 1000
const DEFAULT_EMBEDDING_IDLE_TIMEOUT_MS = 60 * 1000
/** Search by meaning's other defaults (see EmbeddingOptions). */
const DEFAULT_EMBEDDING_MAX_TOKENS = 512
const DEFAULT_EMBEDDING_THREADS = 2
const DEFAULT_EMBEDDING_REQUEST_TIMEOUT_MS = 60 * 1000
const DEFAULT_SEARCH_TIMEOUT_MS = 5 * 1000
const DEFAULT_EMBEDDING_MODEL_NAME = 'embedding-model'
/** How many Segments search by meaning offers to the fusion with word search. */
const MEANING_CANDIDATES = 20
/** As many hits as word search gives. */
const HYBRID_SEARCH_LIMIT = 50
/** Segments a Question's Answer is built from (each sent with its neighbors). */
const ASK_SEGMENTS = 10
/** Neighbors sent on each side of each of those, as they were embedded with it. */
const ASK_CONTEXT_SEGMENTS = 1
/** Segments word search offers to the fusion for a Question. */
const ASK_WORD_CANDIDATES = 20
const ASK_MISSING_KEY_HINT = 'add it in Settings to ask questions, or answer them with Ollama'
/** Segments embedded per request while indexing: a search waits at most for one of these. */
const INDEX_BATCH = 32
const DAY_MS = 24 * 60 * 60 * 1000
const CLOSED_MID_TRANSCRIPT = 'Meeting Copilot was closed before the Final Transcript finished'
const CLOSED_MID_SEPARATION = 'Meeting Copilot was closed before its Speakers were told apart'
const CLOSED_MID_RETRANSCRIPTION = 'Meeting Copilot was closed before it finished'
const QUIT_MID_RETRANSCRIPTION = 'Meeting Copilot quit before it finished'
/** Stages in which the engine is working on a Meeting that already stopped recording. */
const WORKING_STAGES: MeetingStage[] = ['transcribing', 'separating-speakers', 'summarizing']
/** A Meeting in one of these stages holds search by meaning back (see `meetingBusy`). */
const BUSY_STAGES: MeetingStage[] = ['recording', ...WORKING_STAGES]
const EXPORT_SETTINGS_KEY = 'export'
const GLOBAL_SHORTCUT_KEY = 'globalShortcut'
const MARK_SHORTCUT_KEY = 'markShortcut'
const FLOATING_WINDOW_MODE_KEY = 'floatingWindowMode'
const FLOATING_WINDOW_MODES: readonly FloatingWindowMode[] = ['full', 'pill']
const DEFAULT_EXPORT_SETTINGS: ExportSettings = { autoExport: false, folder: null }

/** A live Meeting's transcription: the Segments of all its Channels, merged in time order. */
interface LiveTranscription {
  language: string | null
  segments: (TranscribedSegment & { channel: Channel })[]
}

/**
 * Per Channel of a live Meeting: who speaks on it (until Speaker separation tells voices
 * apart), and its rank when two Segments start together (the microphone's first).
 */
const liveChannels: Record<Channel, { speaker: string; rank: number }> = {
  microphone: { speaker: USER_SPEAKER, rank: 0 },
  system: { speaker: 'Others', rank: 1 }
}

/** A new Meeting, as stored before any of its work is done. */
const newMeeting = (source: MeetingSource, stage: MeetingStage, createdAt: Date): Meeting => ({
  id: randomUUID(),
  source,
  stage,
  failureReason: null,
  title: null,
  createdAt: createdAt.toISOString(),
  durationMs: null,
  mainLanguage: null,
  summaryFailureReason: null,
  audioKeptAt: null,
  folder: null
})
/**
 * Tuned by the diarization eval (`npm run eval:der`, evals/results/der.md): the lowest DER on
 * the synthetic meetings, and its errors are voices split in two, which the User undoes by
 * giving both the same name. Above it similar voices start to merge, which no renaming undoes.
 */
export const DEFAULT_CLUSTERING_THRESHOLD = 0.35
const defaultTimeBudgetMs = (audioDurationMs: number): number => 30_000 + audioDurationMs / 4

export function createMeetingEngine(options: MeetingEngineOptions): MeetingEngine {
  mkdirSync(options.dataDir, { recursive: true })
  const tmpDir = join(options.dataDir, 'tmp')
  mkdirSync(tmpDir, { recursive: true })
  const audioDir = join(options.dataDir, 'audio')
  mkdirSync(audioDir, { recursive: true })

  const store = new Store(join(options.dataDir, DATABASE_FILE))
  const decoder: AudioDecoder = new AfconvertDecoder()
  const listeners = new Set<EngineEventListener>()
  const inFlight = new Set<Promise<void>>()
  /** Live Meetings being recorded, by Meeting id. */
  const recordings = new Map<string, LiveRecording>()
  /** The Provisional Transcript of each Meeting being recorded, by Meeting id. */
  const provisionals = new Map<string, ProvisionalTranscription>()
  /**
   * Recording Meetings whose last provisional "Me" Segment was dropped as echo: a word it was
   * cut in the middle of, finished by the next piece of audio, is echo too.
   */
  const meetingsEndingInEcho = new Set<string>()
  /** Aborted by close(), so a slow summary provider cannot hold the app open. */
  const closing = new AbortController()
  let closed = false
  /** Aborts a Meeting's Speaker separation when the User deletes it. */
  const separations = new Map<string, AbortController>()
  const now = options.clock ?? (() => new Date())
  const summaryOptions = options.summary ?? {}

  const modelsDir = options.transcription.modelsDir ?? dirname(options.transcription.modelPath)
  const transcriptionModels = () =>
    listTranscriptionModels(modelsDir, options.transcription.modelPath)

  /** The Settings as stored and checked, without what `getSettings` adds for the User. */
  const storedSettings = (): Settings => settingsFrom(store.getAllSettings())
  const currentSettings = (): SettingsState => {
    const settings = storedSettings()
    return {
      ...settings,
      vocabularyInPrompt: vocabularyPrompt(settings.vocabulary).termsInPrompt,
      transcriptionModels: transcriptionModels(),
      knownCallApps: [...KNOWN_CALL_APPS],
      summaryTemplates: SUMMARY_TEMPLATES.map((template) => ({ ...template })),
      openRouterApiKey: apiKeyStatus(OPENROUTER_API_KEY, summaryOptions.environmentApiKey),
      groqApiKey: apiKeyStatus(GROQ_API_KEY, summaryOptions.environmentGroqApiKey)
    }
  }

  function apiKeyStatus(key: ApiKeySecret, environmentKey: string | undefined): ApiKeyStatus {
    if (store.getSecret(key.secret)) return 'saved'
    return environmentKey ? 'environment' : 'missing'
  }

  /** The saved API key, decrypted, or else the environment one. */
  async function apiKey(
    key: ApiKeySecret,
    environmentKey: string | undefined
  ): Promise<string | undefined> {
    const saved = store.getSecret(key.secret)
    if (!saved) return environmentKey || undefined
    try {
      if (!options.secretEncryptor) throw new Error('no encryption available')
      return await options.secretEncryptor.decrypt(saved)
    } catch (error) {
      throw new Error(
        `Could not decrypt the saved ${key.label} API key (${errorMessage(error)}). ` +
          'Save it again in Settings and generate the Summary again.'
      )
    }
  }

  /** Encrypts and saves an API key; refused when this Mac cannot encrypt it. */
  async function saveApiKey(key: ApiKeySecret, value: string): Promise<SettingsState> {
    assertOpen()
    const trimmed = nonBlank(`The ${key.label} API key`)(value)
    const encryptor = options.secretEncryptor
    if (!encryptor || !(await encryptor.isAvailable())) {
      throw new Error(
        'The API key was not saved: this Mac cannot encrypt it (the Keychain is unavailable). ' +
          `Set ${key.variable} in .env instead.`
      )
    }
    const encrypted = await encryptor.encrypt(trimmed)
    assertOpen()
    store.saveSecret(key.secret, encrypted)
    return currentSettings()
  }

  function removeApiKey(key: ApiKeySecret): SettingsState {
    assertOpen()
    store.deleteSecret(key.secret)
    return currentSettings()
  }

  /** The provider the current Settings point at, built for each Summary so changes apply at once. */
  async function currentSummaryConfig(): Promise<SummaryProviderConfig> {
    const settings = currentSettings()
    const request = { timeoutMs: summaryOptions.timeoutMs, language: settings.summaryLanguage }
    if (settings.summaryProvider === 'ollama') {
      return {
        provider: 'ollama',
        baseUrl: settings.ollamaBaseUrl,
        model: settings.ollamaModel,
        ...request
      }
    }
    if (settings.summaryProvider === 'groq') {
      return {
        provider: 'groq',
        baseUrl: summaryOptions.groqBaseUrl ?? GROQ_BASE_URL,
        model: settings.groqModel,
        zdrConfirmed: settings.groqZdrConfirmed,
        // Not even decrypted while Groq is off: the refusal says what to do first.
        apiKey: settings.groqZdrConfirmed
          ? await apiKey(GROQ_API_KEY, summaryOptions.environmentGroqApiKey)
          : undefined,
        ...request
      }
    }
    return {
      provider: 'openrouter',
      baseUrl: summaryOptions.openRouterBaseUrl ?? OPENROUTER_BASE_URL,
      model: settings.openRouterModel,
      apiKey: await apiKey(OPENROUTER_API_KEY, summaryOptions.environmentApiKey),
      ...request
    }
  }

  const emit = (event: EngineEvent): void => {
    for (const listener of listeners) {
      try {
        listener(event)
      } catch (error) {
        console.error('Meeting engine listener failed', error)
      }
    }
  }

  const transcriber: Transcriber = new WhisperServerTranscriber({
    serverPath: options.transcription.whisperServerPath ?? defaultWhisperServerPath(),
    // Read for every piece of work, so a model picked in Settings applies to the next one.
    modelPath: () => {
      const picked = storedSettings().transcriptionModel
      return picked === null ? options.transcription.modelPath : join(modelsDir, picked)
    },
    missingModelHint: (modelPath) =>
      KNOWN_MODEL_FILES.includes(basename(modelPath))
        ? downloadCommand(basename(modelPath))
        : 'npm run setup:models',
    vadModelPath: options.transcription.vadModelPath,
    language: 'auto',
    idleTimeoutMs: options.transcription.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS,
    registry: new ServerRegistry(join(options.dataDir, 'whisper-servers')),
    initialPrompt: () => vocabularyPrompt(storedSettings().vocabulary).prompt,
    onStarted: (url) => {
      transcribersUp++
      // The embedding model never sits in memory beside whisper-server's.
      embedder?.pause()
      emit({ type: 'transcriber-started', url })
    },
    onStopped: (reason) => {
      transcribersUp = Math.max(0, transcribersUp - 1)
      emit({ type: 'transcriber-stopped', reason })
      scheduleIndexing()
    }
  })

  const diarizer: Diarizer | undefined =
    options.diarization &&
    new ProcessDiarizer({
      segmentationModelPath: options.diarization.segmentationModelPath,
      embeddingModelPath: options.diarization.embeddingModelPath,
      threshold: options.diarization.clusteringThreshold ?? DEFAULT_CLUSTERING_THRESHOLD,
      workerPath: options.diarization.workerPath ?? defaultDiarizationWorkerPath(),
      startProcess: options.diarization.startProcess ?? forkDiarizationProcess
    })

  /** whisper-servers up (two for a moment when the transcription model changes). */
  let transcribersUp = 0
  // Without its model (not downloaded yet), search by meaning is off: word search only, and no
  // process started for every search just to fail.
  const embeddingOptions =
    options.embedding &&
    existsSync(options.embedding.modelPath) &&
    existsSync(options.embedding.tokenizerPath)
      ? options.embedding
      : undefined
  const embeddingModel = embeddingOptions?.modelName ?? DEFAULT_EMBEDDING_MODEL_NAME
  const embedder: ProcessEmbedder | undefined =
    embeddingOptions &&
    new ProcessEmbedder({
      modelPath: embeddingOptions.modelPath,
      tokenizerPath: embeddingOptions.tokenizerPath,
      maxTokens: embeddingOptions.maxTokens ?? DEFAULT_EMBEDDING_MAX_TOKENS,
      threads: embeddingOptions.threads ?? DEFAULT_EMBEDDING_THREADS,
      workerPath: embeddingOptions.workerPath ?? defaultEmbeddingWorkerPath(),
      startProcess: embeddingOptions.startProcess ?? forkEmbeddingProcess,
      idleTimeoutMs: embeddingOptions.idleTimeoutMs ?? DEFAULT_EMBEDDING_IDLE_TIMEOUT_MS,
      requestTimeoutMs: embeddingOptions.requestTimeoutMs ?? DEFAULT_EMBEDDING_REQUEST_TIMEOUT_MS,
      onStarted: () => emit({ type: 'embedder-started' }),
      onStopped: (reason) => emit({ type: 'embedder-stopped', reason })
    })

  const moveToStage = (meetingId: string, stage: MeetingStage, reason?: string): void => {
    store.setStage(meetingId, stage, reason ?? null)
    if (BUSY_STAGES.includes(stage)) embedder?.pause()
    emit({ type: 'meeting-stage-changed', meetingId, stage, ...(reason ? { reason } : {}) })
    if (!BUSY_STAGES.includes(stage)) scheduleIndexing()
  }

  /**
   * Whether a Meeting is being recorded or processed (transcription, Speaker separation, Summary):
   * search by meaning then waits, so the Meeting's peak memory does not grow.
   */
  const meetingBusy = (): boolean => meetingBlockingMeaning() !== undefined

  /** Which of those it is, if any: a Meeting being recorded, or one being processed. */
  function meetingBlockingMeaning():
    Extract<UnavailableReason, 'meeting-in-progress' | 'processing'> | undefined {
    const stages = store.listMeetings().map((m) => m.stage)
    if (recordings.size > 0 || stages.includes('recording')) return 'meeting-in-progress'
    if (stages.some((stage) => WORKING_STAGES.includes(stage))) return 'processing'
    return undefined
  }

  /** The oldest Meeting date search by meaning covers, from the retention Setting. */
  const vectorCutoff = (): string =>
    new Date(now().getTime() - storedSettings().vectorRetentionDays * DAY_MS).toISOString()

  let indexing: Promise<void> | undefined
  let indexAgain = false

  /**
   * Indexes, one after the other, the ready Meetings inside the retention window that have no
   * vectors yet, newest first: after a Meeting is ready, at launch (backfill), hourly and when the
   * Setting changes. Background work, so it waits until no Meeting is in progress and
   * whisper-server has stopped; a Meeting starting meanwhile pauses it (the embedding process is
   * stopped) and it picks up later.
   */
  function scheduleIndexing(): void {
    if (!embedder || closed) return
    if (indexing) {
      indexAgain = true
      return
    }
    indexing = indexPending()
      .catch((error: unknown) => {
        if (!closed) console.warn(`Search by meaning could not index: ${errorMessage(error)}`)
      })
      .finally(() => {
        indexing = undefined
        if (indexAgain) {
          indexAgain = false
          scheduleIndexing()
        }
      })
    track(indexing)
  }

  /** Whether background embedding may run now (see scheduleIndexing). */
  const mayIndex = (): boolean =>
    embedder !== undefined && !closed && transcribersUp === 0 && !meetingBusy()

  async function indexPending(): Promise<void> {
    const failed = new Set<string>()
    while (embedder && mayIndex()) {
      const meeting = store.meetingToIndex(vectorCutoff(), embeddingModel)
      if (!meeting) return
      const texts = segmentTexts(meeting.segments, embeddingOptions!.contextSegments ?? 1).map(
        (text) => (embeddingOptions!.passagePrefix ?? '') + text
      )
      const vectors: Float32Array[] = []
      for (let i = 0; i < texts.length; i += INDEX_BATCH) {
        // A Meeting may have started between two batches: stop, and pick up later.
        if (!mayIndex()) return
        vectors.push(...(await embedder.embed(texts.slice(i, i + INDEX_BATCH), 'index')))
      }
      if (vectors.length !== texts.length) {
        throw new Error(`${vectors.length} vectors for ${texts.length} Segments`)
      }
      if (closed || isDeleted(meeting.id)) continue
      try {
        store.saveVectors(
          meeting.id,
          embeddingModel,
          meeting.segments.map((segment, i) => ({
            segmentId: segment.id,
            vector: toVectorBlob(vectors[i])
          }))
        )
      } catch (error) {
        // Its Final Transcript was replaced meanwhile: the next turn of the loop indexes the new
        // one. Failing twice is something else: give up until the next time indexing is scheduled.
        if (failed.has(meeting.id)) throw error
        failed.add(meeting.id)
        continue
      }
      emit({ type: 'meeting-indexed', meetingId: meeting.id })
    }
  }

  /** Deletes the vectors the retention Setting no longer allows (and any of another model). */
  function deleteExpiredVectors(): void {
    if (embedder) store.deleteVectors(vectorCutoff(), embeddingModel)
  }

  /** Where a live Meeting's Channel is recorded: a WAV file that stays valid while it grows. */
  const channelAudioPath = (meetingId: string, channel: Channel): string =>
    join(audioDir, `${meetingId}.${channel}.wav`)

  /** Where an imported file is decoded to, for whisper-server, while it is transcribed. */
  const decodedImportPath = (meetingId: string): string => join(tmpDir, `${meetingId}.wav`)

  /** Every audio file the engine may hold for a Meeting. */
  const audioFilesOf = (meetingId: string): string[] => [
    decodedImportPath(meetingId),
    ...CHANNELS.map((channel) => channelAudioPath(meetingId, channel))
  ]

  const deleteAudioOf = async (meetingId: string): Promise<void> => {
    await Promise.all(audioFilesOf(meetingId).map((path) => rm(path, { force: true })))
  }

  /**
   * The Meeting's Speakers the User can name, with the names the User gave them: the voices
   * Speaker separation told apart and "Others" (voices it could not tell apart, whom the User
   * often still knows, e.g. in a one-on-one call). Never "Me".
   */
  const speakersOf = (id: string): Speaker[] => nameableSpeakers(store, id)

  const getMeeting = (id: string): MeetingDetail | undefined => readMeetingDetail(store, id)

  /** The User may delete a Meeting while its Final Transcript is being produced. */
  const isDeleted = (meetingId: string): boolean => store.getMeeting(meetingId) === undefined

  const assertOpen = (): void => {
    if (closed) throw new Error('The Meeting engine has been closed')
  }

  const track = (work: Promise<void>): void => {
    const job = work.finally(() => inFlight.delete(job))
    inFlight.add(job)
  }

  const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

  /**
   * Generates and stores the Summary. Whatever happens, the Meeting ends up ready with its
   * Final Transcript; a failure is recorded so the User can retry.
   */
  async function summarize(meetingId: string): Promise<void> {
    moveToStage(meetingId, 'summarizing')
    try {
      const settings = storedSettings()
      // The Meeting's own template, else the default one in Settings for a Meeting never
      // summarized; saving the Summary makes it the Meeting's.
      const template = store.getSummaryTemplate(meetingId) ?? settings.defaultSummaryTemplate
      const input = {
        segments: store.getFinalTranscript(meetingId),
        userNotes: store.getUserNotes(meetingId),
        template: templatePrompt(template, settings.customSummaryInstructions)
      }
      const summaryProvider = new ChatCompletionsSummaryProvider(await currentSummaryConfig())
      const result = await summaryProvider.summarize(input, closing.signal)
      if (isDeleted(meetingId)) return
      store.saveSummary(
        meetingId,
        {
          decisions: result.decisions,
          actionItems: result.actionItems,
          openQuestions: result.openQuestions,
          provider: summaryProvider.name,
          model: result.model,
          createdAt: now().toISOString(),
          template
        },
        result.title,
        result.mainLanguage
      )
      await autoExport(meetingId)
      // The User may have deleted the Meeting while its file was being written.
      if (isDeleted(meetingId)) return
    } catch (error) {
      if (isDeleted(meetingId)) return
      store.setSummaryFailure(
        meetingId,
        closed ? 'Meeting Copilot was closed before the Summary finished' : errorMessage(error)
      )
    }
    moveToStage(meetingId, 'ready')
  }

  /** A search's or a Question's vector; rejects with a TimeoutError when it takes too long. */
  async function embedQuery(embedder: ProcessEmbedder, text: string): Promise<Float32Array> {
    const [vector] = await withTimeout(
      embedder.embed([(embeddingOptions!.queryPrefix ?? '') + text], 'query'),
      embeddingOptions!.searchTimeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS
    )
    return vector
  }

  /**
   * The query's vector; undefined when search by meaning is off, fails or takes too long, and never
   * beside whisper-server, even idle after a Meeting: its memory is the Meeting's peak.
   */
  async function queryVector(query: string): Promise<Float32Array | undefined> {
    if (!embedder || transcribersUp > 0 || meetingBusy()) return undefined
    try {
      const vector = await embedQuery(embedder, query)
      return closed ? undefined : vector
    } catch (error) {
      if (!closed) console.warn(`Searching by words only: ${errorMessage(error)}`)
      return undefined
    }
  }

  /**
   * Segments of Meetings inside the vector retention window (within the scope) whose meaning is
   * close to `query`, closest first. None when search by meaning cannot run (see `queryVector`).
   */
  async function meaningHits(query: string, scope: FolderScope | undefined): Promise<SearchHit[]> {
    const vector = await queryVector(query)
    if (!vector) return []
    return nearest(
      vector,
      store.segmentVectors(vectorCutoff(), embeddingModel, scope),
      MEANING_CANDIDATES,
      embeddingOptions!.minSimilarity
    ).map(({ item }) => item)
  }

  /**
   * The Question's vector, or why search by meaning cannot judge it now: unlike search, a Question
   * fails closed (ticket 34), since without the relevance gate its word hits would leave the Mac
   * unchecked.
   */
  async function questionVector(question: string): Promise<{ vector: Float32Array } | Unavailable> {
    if (!embedder) return { unavailable: 'model-missing' }
    const blocked = meetingBlockingMeaning()
    if (blocked) return { unavailable: blocked }
    if (transcribersUp > 0) {
      // whisper-server is only idling after its last work: stop it now rather than make the
      // Question wait up to its idle timeout. The embedding model still never sits beside it.
      await transcriber.stopIfIdle()
      // Work may have started meanwhile (a Meeting, an import).
      const stillBlocked =
        meetingBlockingMeaning() ?? (transcribersUp > 0 ? 'processing' : undefined)
      if (stillBlocked) return { unavailable: stillBlocked }
    }
    try {
      return { vector: await embedQuery(embedder, question) }
    } catch (error) {
      // A Meeting that started meanwhile stops the embedding process: say so, not that it failed.
      const reason = error instanceof TimeoutError ? 'timed-out' : 'failed'
      return { unavailable: meetingBlockingMeaning() ?? reason }
    }
  }

  /**
   * The Segments a Question is answered from, best first: its word hits and the Segments close to
   * it in meaning, through the relevance gate (`questionHits`), fused as search fuses them.
   */
  async function questionSegments(
    question: string,
    since: string,
    scope: FolderScope | undefined
  ): Promise<SearchHit[] | Unavailable> {
    const found = await questionVector(question)
    if ('unavailable' in found) return found
    // A Meeting just processed is indexed once whisper-server stops, usually in about a second:
    // wait for it (as long as for the vector), so its Segments are judged instead of left out, and
    // say so if it takes longer.
    const deadline = Date.now() + (embeddingOptions!.searchTimeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS)
    while (indexing && Date.now() < deadline) {
      await withTimeout(indexing, deadline - Date.now()).catch(() => undefined)
    }
    if (indexing && store.meetingToIndex(since, embeddingModel)) return { unavailable: 'indexing' }
    const match = questionMatchQuery(question)
    const words = match ? store.searchSegments(match, since, scope, ASK_WORD_CANDIDATES) : []
    const minSimilarity = embeddingOptions!.minSimilarity
    const gated = questionHits(
      found.vector,
      store.segmentVectors(since, embeddingModel, scope),
      words,
      {
        withWords: minSimilarity,
        meaningOnly: embeddingOptions!.questionMinSimilarity ?? minSimilarity
      },
      MEANING_CANDIDATES
    )
    return fuseHits(gated.words, gated.meaning, ASK_SEGMENTS)
  }

  /**
   * What a Question sends: each hit Segment with `ASK_CONTEXT_SEGMENTS` neighbors on each side,
   * merged into runs of consecutive Segments, grouped by Meeting, oldest Meeting first.
   */
  function excerptsAround(hits: SearchHit[]): Excerpt[] {
    const hitIds = new Map<string, Set<number>>()
    for (const hit of hits) {
      if (hit.match.source !== 'segment') continue
      const ids = hitIds.get(hit.meetingId) ?? new Set<number>()
      ids.add(hit.match.segmentId)
      hitIds.set(hit.meetingId, ids)
    }
    const excerpts: Excerpt[] = []
    for (const [meetingId, ids] of hitIds) {
      const meeting = store.getMeeting(meetingId)
      if (!meeting) continue
      const transcript = store.getFinalTranscript(meetingId)
      const sent = new Set<number>()
      transcript.forEach((segment, index) => {
        if (!ids.has(segment.id)) return
        const from = Math.max(0, index - ASK_CONTEXT_SEGMENTS)
        const to = Math.min(transcript.length - 1, index + ASK_CONTEXT_SEGMENTS)
        for (let i = from; i <= to; i++) sent.add(i)
      })
      const passages: Segment[][] = []
      let previous = -2
      for (const index of [...sent].sort((a, b) => a - b)) {
        if (index !== previous + 1) passages.push([])
        passages[passages.length - 1].push(transcript[index])
        previous = index
      }
      if (passages.length === 0) continue
      excerpts.push({
        meeting: { id: meeting.id, title: meeting.title, createdAt: meeting.createdAt },
        passages
      })
    }
    return excerpts.sort((a, b) => a.meeting.createdAt.localeCompare(b.meeting.createdAt))
  }

  const exportSettings = (): ExportSettings =>
    store.getSetting<ExportSettings>(EXPORT_SETTINGS_KEY) ?? DEFAULT_EXPORT_SETTINGS

  /** Writes the Meeting to the auto-export folder when the User turned it on. Never throws. */
  async function autoExport(meetingId: string): Promise<void> {
    const { autoExport: enabled, folder } = exportSettings()
    const meeting = getMeeting(meetingId)
    if (!enabled || !folder || !meeting) return
    try {
      const { fileName, markdown } = renderMeetingMarkdown(meeting)
      const filePath = join(folder, fileName)
      await writeFile(filePath, markdown, 'utf8')
      emit({ type: 'meeting-exported', meetingId, filePath })
    } catch (error) {
      emit({ type: 'meeting-export-failed', meetingId, reason: errorMessage(error) })
    }
  }

  /**
   * Transcribes each Channel that recorded sound (one after the other; whisper-server
   * serializes requests anyway), labels its Segments by Speaker and merges them by start
   * time. A Channel of only zeros is skipped, so Whisper cannot hallucinate on silence. "Me"
   * Segments that echo the system audio (the call on speakers) are dropped (see `dropEchoes`).
   */
  async function transcribeChannels(recorded: RecordedChannel[]): Promise<LiveTranscription> {
    const segments: LiveTranscription['segments'] = []
    let language: string | null = null
    let mostSegments = 0
    for (const { channel, path } of recorded.filter((r) => r.hasSound)) {
      const transcription = await transcriber.transcribe(path)
      segments.push(...transcription.segments.map((s) => ({ ...s, channel })))
      // The Channel with the most Segments decides the language until the Summary detects it.
      if (transcription.segments.length > mostSegments) {
        mostSegments = transcription.segments.length
        language = transcription.language
      }
    }
    const rank = (channel: Channel): number => liveChannels[channel].rank
    segments.sort((a, b) => a.startMs - b.startMs || rank(a.channel) - rank(b.channel))
    return { language, segments: storedSettings().removeEcho ? dropEchoes(segments) : segments }
  }

  /**
   * Fails the Meeting whose Final Transcript could not be produced, unless it was deleted. A
   * live Meeting cut short by closing the engine is interrupted instead, as a crash would
   * leave it: its audio is still there, so the next launch offers to finish it.
   */
  function failFinalTranscript(meetingId: string, error: unknown): void {
    const meeting = store.getMeeting(meetingId)
    if (!meeting) return
    if (!closed) moveToStage(meetingId, 'failed', errorMessage(error))
    else if (meeting.source === 'live') moveToStage(meetingId, 'interrupted', CLOSED_MID_TRANSCRIPT)
    else moveToStage(meetingId, 'failed', CLOSED_MID_TRANSCRIPT)
  }

  /** After the Final Transcript: summarize it, or be ready at once when no speech was found. */
  async function summarizeOrFinish(meetingId: string, segmentCount: number): Promise<void> {
    if (segmentCount === 0) moveToStage(meetingId, 'ready')
    else await summarize(meetingId)
  }

  /**
   * After a live Meeting stops: Final Transcript per Channel, then the voices on the system audio
   * are told apart, the audio is deleted (or kept) and the Meeting summarized. If transcription fails the
   * audio is kept, so a later retry (see ticket 07) has something to work from; deleting the
   * Meeting removes it.
   */
  async function finishLiveMeeting(meetingId: string, recorded: RecordedChannel[]): Promise<void> {
    let transcription: LiveTranscription
    try {
      transcription = await transcribeChannels(recorded)
      if (isDeleted(meetingId)) return
      store.saveFinalTranscript(
        meetingId,
        transcription.language,
        transcription.segments.map((s) => ({ ...s, speaker: liveChannels[s.channel].speaker }))
      )
    } catch (error) {
      failFinalTranscript(meetingId, error)
      return
    }
    await separateLiveSpeakersAndSummarize(meetingId, recorded)
  }

  /**
   * Once a live Meeting no longer needs its audio (Final Transcript and Speaker separation done):
   * keeps it when the audio retention Setting says to, marking the Meeting, or deletes it.
   */
  async function keepOrDeleteAudio(meetingId: string): Promise<void> {
    if (storedSettings().audioRetentionDays !== 0) {
      store.setAudioKeptAt(meetingId, now().toISOString())
      return
    }
    try {
      await deleteAudioOf(meetingId)
    } catch (error) {
      // Audio that could not be deleted must not stop the Meeting. Marked as kept, it is what it
      // is (audio on this Mac), and the retention check deletes it at the next launch or sooner.
      console.error('Could not delete the audio of Meeting', meetingId, error)
      store.setAudioKeptAt(meetingId, now().toISOString())
    }
  }

  /**
   * Once a live Meeting's Final Transcript is stored: tells the voices on its system audio apart,
   * then deletes (or keeps) the audio and summarizes. Closing the engine in the middle of the separation
   * leaves the Meeting interrupted with its audio, so finishing it picks up from here.
   */
  async function separateLiveSpeakersAndSummarize(
    meetingId: string,
    recorded: RecordedChannel[]
  ): Promise<void> {
    const transcript = store.getFinalTranscript(meetingId)
    // "Me" is known from its Channel: only the system audio's voices need telling apart.
    const system = recorded.find((r) => r.channel === 'system')
    if (diarizer && system && transcript.some((s) => s.channel === 'system')) {
      const separated = await separateSpeakers(
        meetingId,
        system.path,
        system.durationMs,
        diarizer,
        'system'
      )
      if (isDeleted(meetingId)) return
      if (!separated) {
        moveToStage(meetingId, 'interrupted', CLOSED_MID_SEPARATION)
        return
      }
    }
    await keepOrDeleteAudio(meetingId)
    await summarizeOrFinish(meetingId, transcript.length)
  }

  /** Stops producing a Meeting's Provisional Transcript: it stopped recording or was deleted. */
  const stopProvisional = (meetingId: string): void => {
    provisionals.get(meetingId)?.stop()
    provisionals.delete(meetingId)
    meetingsEndingInEcho.delete(meetingId)
  }

  /**
   * Leaves out of a piece of microphone audio the "Me" Segments that echo what the system audio
   * already said (see `dropEchoes`). Only "Others" Segments transcribed before it are compared:
   * an echo transcribed first stays until the Final Transcript replaces it.
   */
  function withoutEcho(meetingId: string, update: ProvisionalUpdate): ProvisionalUpdate {
    if (update.channel !== 'microphone') return update
    if (!storedSettings().removeEcho) {
      meetingsEndingInEcho.delete(meetingId)
      return update
    }
    const system = store.getProvisionalTranscript(meetingId).filter((s) => s.channel === 'system')
    const carried = meetingsEndingInEcho.has(meetingId) ? null : update.carried
    const echoes = update.segments.map((s) => isEcho(s, system))
    if (echoes.length > 0) {
      if (echoes.at(-1)) meetingsEndingInEcho.add(meetingId)
      else meetingsEndingInEcho.delete(meetingId)
    }
    return { ...update, carried, segments: update.segments.filter((_, i) => !echoes[i]) }
  }

  /** Stores and announces what a piece of a live Meeting's audio was transcribed to. */
  function addProvisional(meetingId: string, transcribed: ProvisionalUpdate): void {
    if (closed || !provisionals.has(meetingId)) return
    const update = withoutEcho(meetingId, transcribed)
    const segments = store.addProvisionalSegments(
      meetingId,
      update.channel,
      liveChannels[update.channel].speaker,
      update.carried,
      update.segments
    )
    if (segments.length > 0) emit({ type: 'provisional-segments', meetingId, segments })
  }

  /** A stored global shortcut, checked again as Settings are: one only a hand-edited database could hold falls back to the default. */
  const storedShortcut = (key: string, fallback: string): string => {
    const stored = store.getSetting<unknown>(key)
    try {
      return typeof stored === 'string' ? normalizeShortcut(stored) : fallback
    } catch {
      return fallback
    }
  }

  const recordingOf = (meetingId: string): LiveRecording => {
    const recording = recordings.get(meetingId)
    if (!recording) throw new Error(`No Meeting is recording with id ${meetingId}`)
    return recording
  }

  /**
   * Labels the Final Transcript's Segments from `channel` with the voices told apart in its
   * audio; imported Segments have no Channel, so null labels them all. On failure or after the
   * time budget, the Segments keep the Speaker they had (none, or "Others"): the Meeting goes on.
   * Resolves false when closing the engine cut the separation short, true otherwise.
   */
  async function separateSpeakers(
    meetingId: string,
    wavPath: string,
    audioDurationMs: number,
    diarizer: Diarizer,
    channel: Channel | null
  ): Promise<boolean> {
    // A Meeting finished after an interruption is already there.
    if (store.getMeeting(meetingId)?.stage !== 'separating-speakers') {
      moveToStage(meetingId, 'separating-speakers')
    }
    const turns = await diarize(meetingId, wavPath, audioDurationMs, diarizer)
    if (turns === 'closed') return false
    if (turns && !isDeleted(meetingId)) {
      const segments = store.getFinalTranscript(meetingId).filter((s) => s.channel === channel)
      store.setSpeakers(meetingId, labelSegments(segments, turns))
    }
    return true
  }

  /**
   * Tells the voices in a WAV apart (deleting the Meeting kills it). Resolves with the Speaker
   * turns, null when separation failed or ran out of time (logged: the Meeting goes on without),
   * or "closed" when closing the engine cut it short.
   */
  async function diarize(
    meetingId: string,
    wavPath: string,
    audioDurationMs: number,
    diarizer: Diarizer
  ): Promise<SpeakerTurn[] | null | 'closed'> {
    const deleted = new AbortController()
    separations.set(meetingId, deleted)
    try {
      return await diarizer.diarize(wavPath, {
        timeBudgetMs: options.diarization?.timeBudgetMs ?? defaultTimeBudgetMs(audioDurationMs),
        signal: AbortSignal.any([closing.signal, deleted.signal])
      })
    } catch (error) {
      if (closed) return 'closed'
      if (!isDeleted(meetingId)) {
        console.warn(`Speakers of Meeting ${meetingId} were not told apart: ${errorMessage(error)}`)
      }
      return null
    } finally {
      separations.delete(meetingId)
    }
  }

  const AUDIO_NOT_KEPT =
    "This Meeting's audio was not kept (or was deleted under audio retention), so it cannot be " +
    'transcribed again. To transcribe future Meetings again, keep their audio in Settings.'

  /** The Meeting, if it can be transcribed again: ready, with its audio kept. Throws why not. */
  /** Meetings whose kept audio is being read for a re-transcription that hasn't started yet. */
  const preparingRetranscription = new Set<string>()

  function retranscribable(meeting: Meeting | undefined): Meeting {
    if (meeting?.stage !== 'ready') {
      throw new Error(
        `Only a ready Meeting can be transcribed again (this one is ${meeting?.stage ?? 'deleted'})`
      )
    }
    if (meeting.audioKeptAt === null) throw new Error(AUDIO_NOT_KEPT)
    return meeting
  }

  /** A Meeting's kept audio, read back for transcribing it again. */
  async function keptAudioOf(meeting: Meeting): Promise<RecordedChannel[]> {
    const recorded = (
      await Promise.all(
        CHANNELS.map((channel) =>
          readRecordedChannel(channel, channelAudioPath(meeting.id, channel))
        )
      )
    ).filter((channel) => channel !== undefined)
    if (recorded.length === 0) throw new Error(AUDIO_NOT_KEPT)
    return recorded
  }

  /**
   * Transcribes a ready live Meeting again from its kept audio and tells its voices apart, all in
   * memory, then replaces its Final Transcript in one go (see `Store.replaceFinalTranscript`): a
   * failure, a close or a crash at any point leaves the Meeting as it was. It is not summarized
   * again; its Summary is marked stale.
   */
  async function retranscribe(meetingId: string, recorded: RecordedChannel[]): Promise<void> {
    try {
      const transcription = await transcribeChannels(recorded)
      if (isDeleted(meetingId)) return
      const segments = transcription.segments.map((s, index) => ({
        ...s,
        id: index,
        speaker: liveChannels[s.channel].speaker
      }))
      const system = recorded.find((r) => r.channel === 'system')
      const systemSegments = segments.filter((s) => s.channel === 'system')
      if (diarizer && system && systemSegments.length > 0) {
        moveToStage(meetingId, 'separating-speakers')
        const turns = await diarize(meetingId, system.path, system.durationMs, diarizer)
        if (turns === 'closed') throw new Error(CLOSED_MID_RETRANSCRIPTION)
        if (isDeleted(meetingId)) return
        const labels = turns ? labelSegments(systemSegments, turns) : new Map<number, string>()
        for (const segment of systemSegments) {
          segment.speaker = labels.get(segment.id) ?? segment.speaker
        }
      }
      store.replaceFinalTranscript(meetingId, segments)
      moveToStage(meetingId, 'ready')
    } catch (error) {
      if (isDeleted(meetingId)) return
      const reason = closed ? CLOSED_MID_RETRANSCRIPTION : errorMessage(error)
      moveToStage(meetingId, 'ready', `Could not transcribe it again: ${reason}`)
    }
  }

  async function produceFinalTranscript(meetingId: string, filePath: string): Promise<void> {
    const wavPath = decodedImportPath(meetingId)
    let transcription: Transcription
    try {
      let audioDurationMs: number
      try {
        audioDurationMs = (await decoder.toWhisperWav(filePath, wavPath)).durationMs
        store.setDuration(meetingId, audioDurationMs)
        transcription = await transcriber.transcribe(wavPath)
        if (isDeleted(meetingId)) return
        store.saveFinalTranscript(
          meetingId,
          transcription.language,
          // Imported audio has no Channel; Speakers are told apart next.
          transcription.segments.map((s) => ({ ...s, channel: null, speaker: null }))
        )
      } catch (error) {
        failFinalTranscript(meetingId, error)
        return
      }
      // Nothing to tell apart when no speech was found.
      if (diarizer && transcription.segments.length > 0) {
        await separateSpeakers(meetingId, wavPath, audioDurationMs, diarizer, null)
        if (isDeleted(meetingId)) return
      }
    } finally {
      await rm(wavPath, { force: true })
    }
    await summarizeOrFinish(meetingId, transcription.segments.length)
  }

  /**
   * Reads back the audio a live Meeting left on disk and finishes it as if it had stopped. One
   * whose Final Transcript is already stored (interrupted while its Speakers were told apart)
   * is not transcribed again.
   */
  async function finishFromSavedAudio(meetingId: string, transcribed: boolean): Promise<void> {
    let recorded: RecordedChannel[]
    try {
      const channels = await Promise.all(
        CHANNELS.map((channel) =>
          readRecordedChannel(channel, channelAudioPath(meetingId, channel))
        )
      )
      recorded = channels.filter((channel) => channel !== undefined)
    } catch (error) {
      failFinalTranscript(meetingId, error)
      return
    }
    store.setDuration(meetingId, Math.max(0, ...recorded.map((r) => r.durationMs)))
    if (transcribed) await separateLiveSpeakersAndSummarize(meetingId, recorded)
    else await finishLiveMeeting(meetingId, recorded)
  }

  /**
   * Meetings Meeting Copilot quit in the middle of (a crash, a shutdown, or a close while
   * recording) are found when the engine starts, so none stays stuck in a working stage:
   * - one with its Final Transcript stored only lacks a Summary: it is ready, with a Summary
   *   failure the User can retry;
   * - a live one still has its audio on disk: it is interrupted, to be finished or discarded;
   * - an imported one kept no copy of its file: it failed, and the User imports it again.
   */
  function recoverUnfinishedMeetings(): void {
    for (const meeting of store.listMeetings()) {
      if (meeting.stage === 'recording') {
        interrupt(meeting.id, 'Meeting Copilot quit while this Meeting was recording')
      } else if (
        (meeting.stage === 'transcribing' || meeting.stage === 'separating-speakers') &&
        meeting.audioKeptAt !== null
      ) {
        // Only a re-transcription transcribes a Meeting whose audio is already kept (the pipeline
        // keeps it right before summarizing). It changes nothing until it is done, so the Meeting
        // is as it was, Summary included.
        store.setStage(
          meeting.id,
          'ready',
          `Could not transcribe it again: ${QUIT_MID_RETRANSCRIPTION}`
        )
      } else if (
        meeting.stage === 'separating-speakers' &&
        existsSync(channelAudioPath(meeting.id, 'system'))
      ) {
        // A live one keeps the audio its Speaker separation needs, to be finished later.
        interrupt(meeting.id, 'Meeting Copilot quit before its Speakers were told apart')
      } else if (WORKING_STAGES.includes(meeting.stage)) {
        if (store.getFinalTranscript(meeting.id).length > 0) {
          store.setSummaryFailure(meeting.id, 'Meeting Copilot quit before the Summary finished')
          store.setStage(meeting.id, 'ready', null)
          // The quit may have come between storing the Final Transcript and deleting the audio;
          // audio the retention Setting kept is not leftover.
          if (meeting.audioKeptAt === null) removeAudioFiles(meeting.id)
        } else if (meeting.source === 'live') {
          interrupt(meeting.id, 'Meeting Copilot quit before the Final Transcript finished')
        } else {
          store.setStage(
            meeting.id,
            'failed',
            'Meeting Copilot quit before the Final Transcript finished. Import the file again.'
          )
          // The decoded copy of the imported file, which the quit left behind.
          removeAudioFiles(meeting.id)
        }
      }
    }
  }

  /**
   * Removes a Meeting's audio files, for audio no longer needed: left over by a crash or past
   * its retention. A file that cannot be removed is logged, not thrown, so it never keeps the app
   * from starting; returns whether every file is gone.
   */
  function removeAudioFiles(meetingId: string): boolean {
    let removed = true
    for (const path of audioFilesOf(meetingId)) {
      try {
        rmSync(path, { force: true })
      } catch (error) {
        removed = false
        console.error('Could not delete audio', path, error)
      }
    }
    return removed
  }

  /**
   * Deletes the kept audio the audio retention Setting no longer allows: kept for at least that
   * many days (0: any). Only audio the Setting kept is ever looked at, and only of a ready
   * Meeting: an interrupted or failed recording's audio is what finishing it needs, and is never
   * marked as kept. The Meeting stays, with its Final Transcript and Summary.
   */
  function deleteExpiredAudio(): void {
    const days = storedSettings().audioRetentionDays
    if (days === null) return
    const cutoffMs = now().getTime() - days * DAY_MS
    // A Meeting in the Trash keeps its audio only as long as the Setting allows, too.
    for (const meeting of [...store.listMeetings(), ...store.listTrashedMeetings()]) {
      if (meeting.stage !== 'ready' || meeting.audioKeptAt === null) continue
      if (Date.parse(meeting.audioKeptAt) > cutoffMs) continue
      if (!removeAudioFiles(meeting.id)) continue
      store.setAudioKeptAt(meeting.id, null)
      emit({ type: 'meeting-audio-deleted', meetingId: meeting.id })
    }
  }

  /**
   * Deletes the Meeting for good (see `deleteMeeting`); false when there was no such Meeting.
   * Work in flight on it (recording, transcription, Speaker separation) stops or is dropped.
   */
  async function deleteForGood(id: string): Promise<boolean> {
    if (!store.deleteMeeting(id)) return false
    separations.get(id)?.abort()
    stopProvisional(id)
    const recording = recordings.get(id)
    recordings.delete(id)
    recording?.finish()
    await deleteAudioOf(id)
    emit({ type: 'meeting-deleted', meetingId: id })
    return true
  }

  /** Deletes for good the Meetings in the Trash for `TRASH_RETENTION_DAYS` or more. */
  function purgeTrash(): void {
    const due = store.listTrashedMeetings().filter((m) => isDueForPurge(m.trashedAt, now()))
    if (due.length === 0) return
    track(
      (async () => {
        for (const meeting of due) await deleteForGood(meeting.id)
      })().catch((error: unknown) => {
        // The next check tries again.
        console.error('Could not empty the Trash of its expired Meetings', error)
      })
    )
  }

  function interrupt(meetingId: string, reason: string): void {
    const durationMs = Math.max(
      ...CHANNELS.map((channel) => recordedDurationMs(channelAudioPath(meetingId, channel)))
    )
    store.setDuration(meetingId, durationMs)
    store.setStage(meetingId, 'interrupted', reason)
  }
  /**
   * The startup and hourly checks: the Trash's Meetings against its 30 days, kept audio and
   * vectors against their retention Settings, then indexing the Meetings that lack vectors.
   */
  function housekeeping(): void {
    try {
      purgeTrash()
    } catch (error) {
      console.error('Could not check the Trash', error)
    }
    try {
      deleteExpiredAudio()
    } catch (error) {
      // A failed check must not take the app down; the next one tries again.
      console.error('Could not check kept audio against the retention Setting', error)
    }
    try {
      deleteExpiredVectors()
    } catch (error) {
      console.error('Could not check search by meaning against its retention Setting', error)
    }
    scheduleIndexing()
  }

  recoverUnfinishedMeetings()
  purgeTrash()
  deleteExpiredAudio()
  deleteExpiredVectors()
  const audioRetentionTimer = setInterval(
    housekeeping,
    options.audioRetentionCheckIntervalMs ?? DEFAULT_AUDIO_RETENTION_CHECK_INTERVAL_MS
  )
  // The check alone must not keep a process (a test, a script) alive.
  audioRetentionTimer.unref()
  // Backfill: ready Meetings inside the window that have no vectors yet (e.g. from before).
  scheduleIndexing()

  /**
   * A Folder name as stored: trimmed, not blank and not another Folder's (ignoring case; the
   * Folder `renaming` may keep its own name in another case).
   */
  const folderName = (name: string, renaming?: string): string => {
    const trimmed = nonBlank('A Folder name')(name)
    const key = trimmed.toLocaleLowerCase()
    const taken = store
      .listFolders()
      .find((f) => f.id !== renaming && f.name.toLocaleLowerCase() === key)
    if (taken) throw new Error(`There is already a Folder named “${taken.name}”`)
    return trimmed
  }

  const requireMeeting = (id: string): MeetingDetail => {
    assertOpen()
    const meeting = getMeeting(id)
    if (!meeting) throw new Error(`Meeting not found: ${id}`)
    return meeting
  }

  /** `renameSpeaker`: also what accepting a name suggestion does. */
  const renameSpeaker = (meetingId: string, label: string, name: string): void => {
    assertOpen()
    if (!store.getMeeting(meetingId)) throw new Error(`Meeting not found: ${meetingId}`)
    if (!speakersOf(meetingId).some((speaker) => speaker.label === label)) {
      throw new Error(`This Meeting has no "${label}"`)
    }
    const trimmed = name.trim()
    store.setSpeakerName(meetingId, label, trimmed === '' || trimmed === label ? null : trimmed)
  }

  return {
    async importFile(filePath) {
      assertOpen()
      const extension = extname(filePath).toLowerCase()
      if (!(IMPORTABLE_EXTENSIONS as readonly string[]).includes(extension)) {
        throw new Error(
          `Unsupported audio file "${extension}". Use ${IMPORTABLE_EXTENSIONS.join(', ')}.`
        )
      }
      if (!existsSync(filePath)) throw new Error(`Audio file not found: ${filePath}`)

      const meeting = newMeeting('imported', 'transcribing', now())
      store.insertMeeting(meeting)
      embedder?.pause()
      emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: meeting.stage })

      track(produceFinalTranscript(meeting.id, filePath))
      return meeting
    },

    async startMeeting() {
      assertOpen()
      if (recordings.size > 0) throw new Error('A Meeting is already being recorded')
      const meeting = newMeeting('live', 'recording', now())
      store.insertMeeting(meeting)
      embedder?.pause()
      const provisional = new ProvisionalTranscription({
        transcribe: (samples, previousText) => transcriber.transcribeSamples(samples, previousText),
        onUpdate: (update) => addProvisional(meeting.id, update),
        onError: (error) =>
          console.warn(`Provisional Transcript of Meeting ${meeting.id}: ${errorMessage(error)}`),
        track
      })
      provisionals.set(meeting.id, provisional)
      recordings.set(
        meeting.id,
        new LiveRecording(
          (channel) => channelAudioPath(meeting.id, channel),
          (channel) => emit({ type: 'channel-silent', meetingId: meeting.id, channel }),
          (channel, samples) => provisional.append(channel, samples)
        )
      )
      // The first piece of audio should not wait for whisper-server to load its model.
      track(
        transcriber
          .warmUp()
          .catch((error: unknown) =>
            console.warn(`whisper-server did not start ahead: ${errorMessage(error)}`)
          )
      )
      emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: meeting.stage })
      return meeting
    },

    appendAudio(meetingId, channel, samples) {
      assertOpen()
      recordingOf(meetingId).append(channel, samples)
    },

    async stopMeeting(meetingId) {
      assertOpen()
      const recording = recordingOf(meetingId)
      recordings.delete(meetingId)
      // The Final Transcript covers the audio still waiting to be transcribed live.
      stopProvisional(meetingId)
      const recorded = recording.finish()
      store.setDuration(meetingId, Math.max(0, ...recorded.map((r) => r.durationMs)))
      moveToStage(meetingId, 'transcribing')
      track(finishLiveMeeting(meetingId, recorded))
    },

    async finishMeeting(meetingId) {
      assertOpen()
      const meeting = store.getMeeting(meetingId)
      if (!meeting) throw new Error(`Meeting not found: ${meetingId}`)
      // A live Meeting keeps its audio when its Final Transcript fails; an imported one never
      // keeps a copy of the file it came from.
      const retry = meeting.stage === 'failed' && meeting.source === 'live'
      if (meeting.stage !== 'interrupted' && !retry) {
        throw new Error(
          'Only an interrupted Meeting, or a recorded one whose Final Transcript failed, can be ' +
            `finished (this one is ${meeting.stage})`
        )
      }
      const transcribed = store.getFinalTranscript(meetingId).length > 0
      moveToStage(meetingId, transcribed ? 'separating-speakers' : 'transcribing')
      track(finishFromSavedAudio(meetingId, transcribed))
    },

    async retranscribeMeeting(meetingId) {
      assertOpen()
      const meeting = store.getMeeting(meetingId)
      if (!meeting) throw new Error(`Meeting not found: ${meetingId}`)
      retranscribable(meeting)
      // Claimed before reading the audio, so of two requests at once the first one asked wins
      // (otherwise whichever audio read finished first would).
      if (preparingRetranscription.has(meetingId)) {
        throw new Error('Only a ready Meeting can be transcribed again (this one is transcribing)')
      }
      preparingRetranscription.add(meetingId)
      try {
        const recorded = await keptAudioOf(meeting)
        // Checked again: the Meeting may have changed while its audio was read (the retention
        // check deleting the audio, the User deleting the Meeting).
        retranscribable(store.getMeeting(meetingId))
        moveToStage(meetingId, 'transcribing')
        track(retranscribe(meetingId, recorded))
      } finally {
        preparingRetranscription.delete(meetingId)
      }
    },

    getProvisionalTranscript(meetingId) {
      assertOpen()
      return store.getProvisionalTranscript(meetingId)
    },

    listMeetings: (scope) => store.listMeetings(scope),

    listMeetingItems: (scope) =>
      store.listMeetings(scope).map((meeting) => ({
        ...meeting,
        preview: summaryPreview(store.getSummary(meeting.id)),
        speakers: store.getSpeakers(meeting.id)
      })),

    listFolders() {
      assertOpen()
      return store.listFolders()
    },

    createFolder(name) {
      assertOpen()
      const folder: Folder = { id: randomUUID(), name: folderName(name), meetingCount: 0 }
      store.insertFolder(folder, now().toISOString())
      return folder
    },

    renameFolder(id, name) {
      assertOpen()
      if (!store.renameFolder(id, folderName(name, id))) throw new Error(`Folder not found: ${id}`)
    },

    deleteFolder(id) {
      assertOpen()
      store.deleteFolder(id)
    },

    moveMeeting(meetingId, folderId) {
      assertOpen()
      if (!store.getMeeting(meetingId)) throw new Error(`Meeting not found: ${meetingId}`)
      if (folderId !== null && !store.hasFolder(folderId)) {
        throw new Error(`Folder not found: ${folderId}`)
      }
      store.setFolder(meetingId, folderId)
    },

    getMeeting,

    exportMarkdown: (id) => renderMeetingMarkdown(requireMeeting(id)),

    async exportMeeting(id, filePath) {
      await writeFile(filePath, renderMeetingMarkdown(requireMeeting(id)).markdown, 'utf8')
    },

    meetingText: (id, part) => renderCopyableText(requireMeeting(id), part),

    contextExport(ids) {
      assertOpen()
      const meetings = [...new Set(ids)].map(requireMeeting)
      return renderContext(meetings, { tokenBudget: storedSettings().contextTokenBudget })
    },

    getExportSettings() {
      assertOpen()
      return exportSettings()
    },

    setExportSettings({ autoExport: enabled, folder }) {
      assertOpen()
      if (enabled && !folder) throw new Error('Choose a folder to export Meetings to')
      if (folder !== null && !isAbsolute(folder)) {
        throw new Error('The export folder must be an absolute path')
      }
      store.setSetting(EXPORT_SETTINGS_KEY, { autoExport: enabled, folder })
    },

    getGlobalShortcut() {
      assertOpen()
      return storedShortcut(GLOBAL_SHORTCUT_KEY, DEFAULT_GLOBAL_SHORTCUT)
    },

    setGlobalShortcut(accelerator) {
      assertOpen()
      const shortcut = normalizeShortcut(accelerator)
      if (shortcut === storedShortcut(MARK_SHORTCUT_KEY, DEFAULT_MARK_SHORTCUT)) {
        throw new Error(`${shortcutSymbols(shortcut)} already marks a moment: choose another`)
      }
      store.setSetting(GLOBAL_SHORTCUT_KEY, shortcut)
      return shortcut
    },

    getMarkShortcut() {
      assertOpen()
      return storedShortcut(MARK_SHORTCUT_KEY, DEFAULT_MARK_SHORTCUT)
    },

    setMarkShortcut(accelerator) {
      assertOpen()
      const shortcut = normalizeShortcut(accelerator)
      if (shortcut === storedShortcut(GLOBAL_SHORTCUT_KEY, DEFAULT_GLOBAL_SHORTCUT)) {
        throw new Error(
          `${shortcutSymbols(shortcut)} already starts and stops a Meeting: choose another`
        )
      }
      store.setSetting(MARK_SHORTCUT_KEY, shortcut)
      return shortcut
    },

    getFloatingWindowMode() {
      assertOpen()
      const stored = store.getSetting<unknown>(FLOATING_WINDOW_MODE_KEY)
      return FLOATING_WINDOW_MODES.find((mode) => mode === stored) ?? 'full'
    },

    setFloatingWindowMode(mode) {
      assertOpen()
      if (!FLOATING_WINDOW_MODES.includes(mode)) {
        throw new Error(`"${String(mode)}" is not a floating window mode`)
      }
      store.setSetting(FLOATING_WINDOW_MODE_KEY, mode)
    },

    async regenerateSummary(id) {
      if (closed) throw new Error('The Meeting engine has been closed')
      const meeting = store.getMeeting(id)
      if (!meeting) throw new Error(`No Meeting with id ${id}`)
      if (meeting.stage !== 'ready') {
        throw new Error(`Only a ready Meeting can be summarized (this one is ${meeting.stage})`)
      }
      if (store.getFinalTranscript(id).length === 0) {
        throw new Error('This Meeting has no Final Transcript to summarize')
      }
      track(summarize(id))
    },

    setSummaryTemplate(meetingId, template) {
      assertOpen()
      const id = parseSummaryTemplateId(template)
      if (!store.getMeeting(meetingId)) throw new Error(`Meeting not found: ${meetingId}`)
      if (id === 'custom' && storedSettings().customSummaryInstructions === '') {
        throw new Error('Write your custom instructions in Settings › Summary first')
      }
      store.setSummaryTemplate(meetingId, id)
    },

    searchMeetings(query, scope) {
      assertOpen()
      return store.search(query, scope)
    },

    async hybridSearch(query, scope) {
      assertOpen()
      const words = store.search(query, scope)
      if (!toMatchQuery(query)) return words
      return fuseHits(words, await meaningHits(query, scope), HYBRID_SEARCH_LIMIT)
    },

    async askMeetings(question, scope) {
      assertOpen()
      const text = question.trim()
      if (text === '') throw new Error('A Question cannot be blank')
      if (text.length > QUESTION_MAX_LENGTH) {
        throw new Error(`A Question can be at most ${QUESTION_MAX_LENGTH} characters long`)
      }
      const config = await currentSummaryConfig()
      const openRouter = providerNameOf(config) === 'openrouter'
      // Checked before anything is searched, so the User learns it at once.
      assertProviderUsable(config, ASK_MISSING_KEY_HINT)
      const windowDays = storedSettings().vectorRetentionDays
      const notFound = (reason: NotFoundReason): Answer => ({
        kind: 'not-found',
        reason,
        windowDays
      })
      const since = vectorCutoff()
      if (store.countReadyMeetings(since, scope) === 0) return notFound('no-recent-meetings')

      const hits = await questionSegments(text, since, scope)
      if ('unavailable' in hits) return { kind: 'unavailable', reason: hits.unavailable }
      if (hits.length === 0) return notFound('nothing-relevant')

      const excerpts = excerptsAround(hits)
      const { content, model } = await requestChatCompletion(
        config,
        answerRequestBody(text, excerpts, { model: config.model, openRouter }),
        closing.signal,
        ASK_MISSING_KEY_HINT
      )
      const claims = parseAnswer(content, citableSegments(excerpts))
        // A Meeting the User deleted while the provider answered is not cited.
        .map((claim) => ({
          ...claim,
          citations: claim.citations.filter((c) => !isDeleted(c.meetingId))
        }))
        .filter((claim) => claim.citations.length > 0)
      if (claims.length === 0) return notFound('unsupported')
      return { kind: 'answered', claims, windowDays, provider: providerNameOf(config), model }
    },

    renameMeeting(id, title) {
      assertOpen()
      const trimmed = title.trim()
      if (trimmed === '') throw new Error('A Meeting title cannot be blank')
      if (!store.setTitle(id, trimmed)) throw new Error(`Meeting not found: ${id}`)
    },

    setActionItemDone(meetingId, text, done) {
      assertOpen()
      if (!store.getMeeting(meetingId)) throw new Error(`Meeting not found: ${meetingId}`)
      const summary = store.getSummary(meetingId)
      if (!summary) throw new Error('This Meeting has no Summary')
      const key = actionItemKey(text)
      if (!summary.actionItems.some((item) => actionItemKey(item.text) === key)) {
        throw new Error('This Action Item is no longer in the Summary: regenerated meanwhile?')
      }
      store.setActionItemDone(meetingId, key, done, now().toISOString())
    },

    renameSpeaker,

    setParticipants(meetingId, names) {
      assertOpen()
      if (!store.getMeeting(meetingId)) throw new Error(`Meeting not found: ${meetingId}`)
      const participants = parseParticipants(names)
      store.setParticipants(meetingId, participants)
      return participants
    },

    acceptNameSuggestion(meetingId, label, name) {
      renameSpeaker(meetingId, label, name)
      const trimmed = name.trim()
      if (trimmed === '' || trimmed === label) return
      store.setParticipants(meetingId, withParticipant(store.getParticipants(meetingId), trimmed))
    },

    dismissNameSuggestion(meetingId, label, name) {
      assertOpen()
      if (!store.getMeeting(meetingId)) throw new Error(`Meeting not found: ${meetingId}`)
      if (!speakersOf(meetingId).some((speaker) => speaker.label === label)) {
        throw new Error(`This Meeting has no "${label}"`)
      }
      store.dismissNameSuggestion(meetingId, label, name)
    },

    setUserNotes(meetingId, notes) {
      assertOpen()
      if (!store.getMeeting(meetingId)) throw new Error(`Meeting not found: ${meetingId}`)
      store.setUserNotes(meetingId, notes.trim() === '' ? '' : notes)
    },

    markMoment(meetingId) {
      assertOpen()
      const recording = recordings.get(meetingId)
      if (!recording) throw new Error(`The Meeting ${meetingId} is not being recorded`)
      const atMs = recording.durationMs
      const line = markedMomentLine(atMs)
      store.setUserNotes(meetingId, withLineAdded(store.getUserNotes(meetingId), line))
      emit({ type: 'moment-marked', meetingId, atMs, line })
      return { atMs, line }
    },

    async deleteMeeting(id) {
      assertOpen()
      await deleteForGood(id)
    },

    trashMeeting(id) {
      assertOpen()
      const meeting = store.getMeeting(id)
      if (!meeting) return
      if (!canTrash(meeting.stage) || recordings.has(id)) throw new Error(TRASH_REFUSED)
      store.trashMeeting(id, now().toISOString())
      emit({ type: 'meeting-trashed', meetingId: id })
    },

    restoreMeeting(id) {
      assertOpen()
      if (!store.restoreMeeting(id)) return
      emit({ type: 'meeting-restored', meetingId: id })
      // Its vectors may have been skipped or expired while it was in the Trash.
      scheduleIndexing()
    },

    listTrash() {
      assertOpen()
      return store.listTrashedMeetings().map(toTrashedMeeting)
    },

    async emptyTrash() {
      assertOpen()
      for (const meeting of store.listTrashedMeetings()) await deleteForGood(meeting.id)
    },

    meetingPresence(id) {
      assertOpen()
      return meetingPresence(store, id)
    },

    getSettings() {
      assertOpen()
      return currentSettings()
    },

    updateSettings(changes) {
      assertOpen()
      const valid = validateSettingsChange(changes)
      const picked = valid.transcriptionModel
      if (picked && !transcriptionModels().some((m) => m.file === picked && m.installed)) {
        throw new Error(
          `The transcription model ${picked} is not downloaded. Download it with \`${downloadCommand(picked)}\`.`
        )
      }
      store.saveSettings(valid)
      if ('audioRetentionDays' in valid) deleteExpiredAudio()
      if ('vectorRetentionDays' in valid) {
        deleteExpiredVectors()
        scheduleIndexing()
      }
      return currentSettings()
    },

    saveOpenRouterApiKey: (key) => saveApiKey(OPENROUTER_API_KEY, key),
    removeOpenRouterApiKey: () => removeApiKey(OPENROUTER_API_KEY),
    saveGroqApiKey: (key) => saveApiKey(GROQ_API_KEY, key),
    removeGroqApiKey: () => removeApiKey(GROQ_API_KEY),

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async close() {
      if (closed) return
      closed = true
      closing.abort()
      clearInterval(audioRetentionTimer)
      // A Meeting still recording keeps its audio and stays "recording", so it can be found
      // as interrupted and finished later.
      for (const recording of recordings.values()) recording.finish()
      recordings.clear()
      for (const meetingId of [...provisionals.keys()]) stopProvisional(meetingId)
      embedder?.close()
      await transcriber.close()
      await Promise.allSettled([...inFlight])
      listeners.clear()
      store.close()
    }
  }
}

/** Why search by meaning cannot judge a Question now (see `questionVector`). */
type Unavailable = { unavailable: UnavailableReason }

/** What `withTimeout` rejects with when the promise did not settle in time. */
class TimeoutError extends Error {}

/** `promise`, or a rejection once `ms` have passed (the work itself goes on). */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(`no answer in ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
