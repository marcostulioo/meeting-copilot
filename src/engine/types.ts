// Domain types of the Meeting engine. Vocabulary follows GLOSSARY.md.
// This file has no runtime code, so the renderer can import it as types only.

export type MeetingSource = 'live' | 'imported'

export type MeetingStage =
  | 'recording'
  /**
   * Left unfinished when Meeting Copilot quit (a crash, a shutdown) while it was recording or
   * producing its Final Transcript; `finishMeeting` finishes it from the audio saved so far.
   */
  | 'interrupted'
  | 'transcribing'
  | 'separating-speakers'
  | 'summarizing'
  | 'ready'
  | 'failed'

/** The source of a piece of audio. Imported Meetings have no Channel. */
export type Channel = 'microphone' | 'system'

export interface Meeting {
  id: string
  source: MeetingSource
  stage: MeetingStage
  /**
   * Why the Meeting failed or was interrupted, when stage is "failed" or "interrupted"; on a
   * "ready" Meeting, why transcribing it again did not finish (it kept its Final Transcript).
   */
  failureReason: string | null
  /** Generated with the Summary (null until then) and editable by the User. */
  title: string | null
  /** ISO 8601 timestamp of when the Meeting was created. */
  createdAt: string
  durationMs: number | null
  /**
   * Main language, e.g. "portuguese": detected by transcription, then replaced by the
   * language the Summary detected over the whole Final Transcript.
   */
  mainLanguage: string | null
  /** Why the last Summary attempt failed; null when it worked or was never tried. */
  summaryFailureReason: string | null
  /**
   * ISO 8601 timestamp of when the audio retention Setting kept this live Meeting's audio, after
   * its Final Transcript; null when no audio is kept (deleted, never kept, or imported).
   */
  audioKeptAt: string | null
  /** The Folder the User put the Meeting in; null while it is in none. */
  folder: FolderRef | null
}

/**
 * A Meeting in the Trash: deleted by the User, still restorable until `purgeAt`. Nothing reads it
 * (list, search, Ask, Copy as context, the MCP server) until it is restored.
 */
export interface TrashedMeeting extends Meeting {
  /** ISO 8601 timestamp of when the User moved it to the Trash. */
  trashedAt: string
  /**
   * ISO 8601 timestamp from which the hourly housekeeping deletes it for good:
   * `TRASH_RETENTION_DAYS` after `trashedAt`.
   */
  purgeAt: string
}

/**
 * Where a Meeting ID stands: a Meeting the app shows, one in the Trash, or none (never existed,
 * or deleted for good). Lets a link to a Meeting say why it cannot open it.
 */
export type MeetingPresence = 'present' | 'trashed' | 'unknown'

/** A named group of Meetings chosen by the User. Folders don't nest. */
export interface Folder {
  id: string
  /** Unique among Folders, ignoring case. */
  name: string
  /** How many Meetings are in it. */
  meetingCount: number
}

/** Which Folder a Meeting is in, as a Meeting carries it. */
export type FolderRef = Pick<Folder, 'id' | 'name'>

/**
 * Which Meetings a list or a search covers: the ones in the Folder `folderId`, or, for null, the
 * ones in no Folder. Without a scope, every Meeting.
 */
export interface FolderScope {
  folderId: string | null
}

export interface Segment {
  id: number
  channel: Channel | null
  /**
   * Who said it, as the User named them: "Me" (or the User's name, Settings.userName), "Others",
   * "Speaker 1"… or the name the User gave that Speaker in this Meeting. null when the voice
   * could not be told apart. The microphone Channel's Segments are always the User's.
   */
  speaker: string | null
  startMs: number
  endMs: number
  text: string
}

/**
 * Where Summaries are generated: OpenRouter (default), Groq (direct, once the User confirms Zero
 * Data Retention) or a local Ollama (offline mode).
 */
export type SummaryProviderName = 'openrouter' | 'groq' | 'ollama'

/**
 * What the User can change in Settings. Stored by the engine; the API keys are not part of it
 * (see `SettingsState.openRouterApiKey` and `SettingsState.groqApiKey`).
 */
export interface Settings {
  /** Where Summaries are generated. OpenRouter requests always carry the privacy routing. */
  summaryProvider: SummaryProviderName
  /** OpenRouter model, e.g. "deepseek/deepseek-v4.1-flash". */
  openRouterModel: string
  /** Groq model, e.g. "openai/gpt-oss-120b". */
  groqModel: string
  /**
   * Whether the User confirmed they turned on Zero Data Retention in the Groq console (Settings ›
   * Data Controls). Off by default; while off, nothing is sent to Groq. The app cannot check it.
   */
  groqZdrConfirmed: boolean
  /** Base URL of Ollama's OpenAI-compatible API; must be a server on this Mac. */
  ollamaBaseUrl: string
  /** Ollama model, e.g. "qwen3:8b". */
  ollamaModel: string
  /**
   * The language every Summary is written in, as a lowercase English name (e.g. "portuguese");
   * null writes each Summary in its Meeting's main language.
   */
  summaryLanguage: string | null
  /**
   * Names and terms transcription should spell as written here (people, products, jargon), in
   * the User's order. Passed to Whisper as its initial prompt; only the terms that fit the
   * prompt's limit are used, first ones first (see `SettingsState.vocabularyInPrompt`).
   */
  vocabulary: string[]
  /**
   * What happens to a live Meeting's audio once its Final Transcript is done: 0 deletes it right
   * away (the default), N keeps it for N days, null keeps it until the User deletes the Meeting.
   * Applies to all kept audio, so lowering it deletes audio already kept longer than that.
   */
  audioRetentionDays: number | null
  /**
   * The Whisper model that transcribes, as its file name in the models folder (e.g.
   * "ggml-small.bin"); null for the default one. Only a known, downloaded model can be picked.
   * whisper-server restarts with it for the next transcription.
   */
  transcriptionModel: string | null
  /**
   * Whether "Me" Segments that repeat what the system audio says at the same time are dropped
   * from a live Meeting's transcript: the microphone picking up the call when it plays on
   * speakers instead of headphones. On by default.
   */
  removeEcho: boolean
  /**
   * About how many tokens "Copy as context" fits several Meetings in (see `ContextExport`):
   * 150,000 by default, room for an assistant with a 200k-token context window.
   */
  contextTokenBudget: number
  /**
   * Whether a notification offers to record when a call app (`callApps`) starts using the
   * microphone. Never starts a Meeting by itself. Off by default: while this or
   * `stopWhenCallEnds` is on, a small helper process watches which apps use audio.
   */
  offerToRecordCalls: boolean
  /**
   * Whether a Meeting that recorded a call stops by itself once every call app in it has left
   * both the microphone and the speakers for 30 seconds. Off by default.
   */
  stopWhenCallEnds: boolean
  /** macOS bundle ids of the apps whose use of the microphone means a call, e.g. "us.zoom.xos". */
  callApps: string[]
  /**
   * For how many days after a Meeting search finds its Segments by meaning as well as by words:
   * 7, 14 or 30 (the default). The vectors of older Meetings are deleted; word search, export and
   * the MCP server keep working for them.
   */
  vectorRetentionDays: VectorRetentionDays
  /**
   * The User's name, shown instead of the Speaker "Me" wherever a Speaker is shown: the app, the
   * Markdown and Context exports, the MCP server's answers and the Summary prompt. Segments keep
   * the label "Me". Blank ("", the default) shows "Me". One line, at most 60 characters.
   */
  userName: string
  /**
   * The Summary template a Meeting is summarized with until the User picks another for it ("default"
   * until changed). A Meeting keeps the template of its last Summary, so changing this only
   * affects Meetings not summarized yet.
   */
  defaultSummaryTemplate: SummaryTemplateId
  /**
   * The User's own instructions for a Summary: what the "custom" template asks the model for.
   * Blank ("", the default) leaves the "custom" template with nothing to add. At most 2,000
   * characters.
   */
  customSummaryInstructions: string
}

/**
 * A Summary template: what shapes the instructions of a Meeting's Summary prompt (never its
 * fields, its evidence rules or where it is sent). "custom" uses the User's own instructions.
 */
export type SummaryTemplateId =
  'default' | 'one-on-one' | 'stand-up' | 'client-call' | 'interview' | 'custom'

/** A Summary template as the app lists it. */
export interface SummaryTemplate {
  id: SummaryTemplateId
  /** e.g. "Stand-up". */
  name: string
  /** One line on what it is for. */
  description: string
}

/** The choices of `Settings.vectorRetentionDays`. */
export type VectorRetentionDays = 7 | 14 | 30

/** A Whisper model the User can transcribe with, and what the evals measured of it. */
export interface TranscriptionModel {
  /** File name in the models folder, e.g. "ggml-large-v3-turbo-q5_0.bin". */
  file: string
  /** e.g. "Large v3 Turbo (q5_0)". */
  name: string
  /** Size of the download, in MB. */
  sizeMb: number
  /** Peak memory of whisper-server while it transcribes with it, in MB. */
  memoryMb: number
  /** Word error rate on the eval's synthetic pt-BR meetings (lower is better). */
  werPercent: number
  /** Time to transcribe ÷ audio duration, on an Apple M5 (lower is faster). */
  realTimeFactor: number
  /** Whether it is in the models folder. */
  installed: boolean
  /** Whether it is the one used while the User has picked none. */
  default: boolean
  /** The command that downloads it, for one that is not installed. */
  downloadCommand: string
}

/**
 * Where an API key (OpenRouter's or Groq's) comes from: saved encrypted in Settings, its
 * environment variable (OPENROUTER_API_KEY or GROQ_API_KEY, for development and evals), or
 * nowhere. The key itself never leaves the engine.
 */
export type ApiKeyStatus = 'saved' | 'environment' | 'missing'

/** Settings as the Settings window shows them. */
export interface SettingsState extends Settings {
  openRouterApiKey: ApiKeyStatus
  groqApiKey: ApiKeyStatus
  /**
   * How many of the Vocabulary's terms (the first ones) fit Whisper's initial prompt and are
   * used; the rest are kept but not sent.
   */
  vocabularyInPrompt: number
  /** The Whisper models Meeting Copilot knows, downloaded or not. */
  transcriptionModels: TranscriptionModel[]
  /** The call apps Meeting Copilot knows by name (the ones `callApps` starts with). */
  knownCallApps: KnownCallApp[]
  /** Every Summary template, in the order the app lists them: built-in ones, then "custom". */
  summaryTemplates: SummaryTemplate[]
}

/** An app whose use of the microphone means a call, known by its macOS bundle id. */
export interface KnownCallApp {
  bundleId: string
  name: string
  /**
   * A browser is not always on a call when it uses the microphone (voice search, dictation, a
   * voice note), so a call in one only counts once the microphone stayed on for a while.
   */
  browser: boolean
}

/** A Decision or Open Question, linked to the Segments that serve as its evidence. */
export interface SummaryItem {
  text: string
  /** IDs of Segments of the same Meeting's Final Transcript. */
  evidenceSegmentIds: number[]
}

/** An Action Item as the Summary provider extracts it, before the User can check it off. */
export interface GeneratedActionItem extends SummaryItem {
  /** Who took it on, when it was said. */
  owner: string | null
  /** When it is due, as said in the Meeting (e.g. "next Friday"), when it was said. */
  dueDate: string | null
}

export interface ActionItem extends GeneratedActionItem {
  /**
   * Whether the User checked it off. Stored per Meeting by the item's text (see
   * `actionItemKey`), so a regenerated Summary keeps it for an item with the same text.
   */
  done: boolean
}

export interface Summary {
  decisions: SummaryItem[]
  actionItems: ActionItem[]
  openQuestions: SummaryItem[]
  provider: SummaryProviderName
  /** The model that produced it, as the provider reported it. */
  model: string
  /** ISO 8601 timestamp of when it was generated. */
  createdAt: string
  /** The Summary template it was generated with ("default" for one made before templates). */
  template: SummaryTemplateId
  /**
   * True once the Meeting was transcribed again after it was generated: it was made from the
   * previous Final Transcript (its evidence moved to the new Segments it overlaps) until the User
   * regenerates it.
   */
  stale: boolean
}

/**
 * One of the voices in a Meeting the User can name: one Speaker separation told apart, or the
 * "Others" of a live Meeting. Never "Me".
 */
export interface Speaker {
  /**
   * The label Speaker separation gave it, e.g. "Speaker 2", or "Others" for system audio whose
   * voices it could not tell apart.
   */
  label: string
  /** The name the User gave it in this Meeting, or the label until then. */
  name: string
}

export interface MeetingDetail extends Meeting {
  finalTranscript: Segment[]
  /** The voices told apart in the Meeting (never "Me" or "Others"), in order of first appearance. */
  speakers: Speaker[]
  summary: Summary | null
  /**
   * What the User typed about the Meeting, during or after it (empty when nothing). Sent with
   * the Final Transcript as context for the Summary, never as its evidence.
   */
  userNotes: string
  /**
   * The Summary template its next Summary uses: the one the User picked for it, else the one of
   * its last Summary; null when it has neither (the default template in Settings applies).
   */
  summaryTemplate: SummaryTemplateId | null
  /**
   * Who took part, as the User listed them (in their order, no two alike ignoring case and
   * accents); empty until the User adds someone or accepts a name suggestion.
   */
  participants: string[]
  /**
   * Names suggested for the Speakers the User has not named yet, guessed from what was said
   * (never from their voices); only for a ready Meeting. Accepting one names the Speaker as a
   * rename does; dismissing one hides it for good.
   */
  nameSuggestions: NameSuggestion[]
}

/**
 * Why a name is suggested for a Speaker: they introduced themselves ("aqui é o Bruno", "I'm
 * Carla"), or another Speaker addressed them right after or before their turn ("Obrigado, Ana",
 * "E você, Ana?").
 */
export type NameSuggestionReason = 'introduced' | 'addressed'

/**
 * A name the Final Transcript suggests for one unnamed Speaker, with the Segments that support
 * it, like a Summary item's evidence. Computed on the Mac from the transcript's text alone.
 */
export interface NameSuggestion {
  /** The Speaker it would name, by label (e.g. "Speaker 2"). */
  label: string
  /** e.g. "Ana"; spelled as in the participants when it is one of them. */
  name: string
  /** The strongest kind of clue behind it. */
  reason: NameSuggestionReason
  /** IDs of the Final Transcript Segments that support it, in order. */
  evidenceSegmentIds: number[]
}

/**
 * A Meeting as the history's Meeting list shows it: enough to recall it at a glance without
 * opening it.
 */
export interface MeetingListItem extends Meeting {
  /**
   * One line of its Summary: the first Decision, else the Summary's first item (Action Item,
   * then Open Question), up to its first line break; null without one.
   */
  preview: string | null
  /** Its Speakers in order of first appearance, "Me" and "Others" included, as the User named them. */
  speakers: Speaker[]
}

/** A piece of a search excerpt; `matched` pieces are the words that matched the query. */
export interface ExcerptPart {
  text: string
  matched: boolean
}

/** Where a search hit matched: the Meeting's title, its User Notes or one of its Final Transcript Segments. */
export type SearchMatch =
  | { source: 'title' }
  | { source: 'user-notes' }
  | { source: 'segment'; segmentId: number; startMs: number }

export interface SearchHit {
  meetingId: string
  meetingTitle: string | null
  meetingCreatedAt: string
  match: SearchMatch
  /** The matching text, or a window of it around the match, split at the matched words. */
  excerpt: ExcerptPart[]
  /**
   * True when the hit was found by meaning only: a Segment of a recent Meeting close to what the
   * User typed, without the words typed (so no part of its excerpt is matched).
   */
  byMeaning?: true
}

/** A link from an Answer to the Segment it relies on, with what opening it needs and shows. */
export interface Citation {
  meetingId: string
  meetingTitle: string | null
  meetingCreatedAt: string
  segmentId: number
  startMs: number
  /** Who said it, as the User named them in that Meeting; null when the voice was not told apart. */
  speaker: string | null
  text: string
}

/** One statement of an Answer, with the Citations that back it (at least one). */
export interface AnswerClaim {
  text: string
  citations: Citation[]
}

/**
 * Why an Answer found nothing: no ready Meeting inside the vector retention window (in the
 * Folder asked about); no Segment close enough to the Question, so nothing was sent to the
 * Summary provider; or the provider found no answer in the Segments sent (or cited none of them).
 */
export type NotFoundReason = 'no-recent-meetings' | 'nothing-relevant' | 'unsupported'

/**
 * Why a Question was not looked into: search by meaning, which judges which Segments are relevant
 * enough to send, cannot run now, so nothing is sent (ticket 34). A Meeting is being recorded, or
 * processed (transcription, Speaker separation, Summary), and the embedding model never sits in
 * memory beside them; a recent Meeting is still being indexed, so its Segments cannot be judged
 * yet; the embedding model is not downloaded; or it did not answer in time, or failed. All but
 * `model-missing` clear by themselves: the Question can be asked again.
 */
export type UnavailableReason =
  'meeting-in-progress' | 'processing' | 'indexing' | 'model-missing' | 'timed-out' | 'failed'

/**
 * The reply to a Question, built only from Segments of the User's recent Meetings. `windowDays`
 * is how far back it looked (the vector retention Setting). Answers are never stored.
 */
export type Answer =
  | {
      kind: 'answered'
      claims: AnswerClaim[]
      windowDays: number
      provider: SummaryProviderName
      /** The model that answered, as the provider reported it. */
      model: string
    }
  | { kind: 'not-found'; reason: NotFoundReason; windowDays: number }
  | { kind: 'unavailable'; reason: UnavailableReason }

/** A Meeting rendered for export: the Markdown and a file name safe for macOS. */
export interface MeetingMarkdown {
  fileName: string
  markdown: string
}

/**
 * Meetings rendered as one Markdown document to paste into an assistant as context, and how it
 * fit the token budget.
 */
export interface ContextExport {
  markdown: string
  meetingCount: number
  /** Rough count of the document's tokens: no tokenizer is shipped, and it errs high. */
  tokenEstimate: number
  /** The budget it was made to fit. */
  tokenBudget: number
  /** How many Meetings had their Final Transcript, User Notes or Summary cut to fit. */
  trimmedMeetings: number
}

/** What "Copy as context" tells the User once the document is on the clipboard. */
export type ContextCopy = Omit<ContextExport, 'markdown'>

/** Which part of a Meeting the User copies to the clipboard. */
export type CopyablePart = 'summary' | 'transcript'

/** Whether each Meeting is exported to Markdown automatically after its Summary, and where. */
export interface ExportSettings {
  autoExport: boolean
  /** Absolute path of the folder; kept when auto-export is turned off. */
  folder: string | null
}

/**
 * Why whisper-server stopped: after the idle timeout, unexpectedly, because the engine closed, or
 * because the User picked another transcription model (once the work it was doing finished).
 */
export type TranscriberStopReason = 'idle' | 'crashed' | 'closed' | 'model-changed'

/**
 * Why the embedding process (search by meaning) stopped: after its idle timeout, unexpectedly,
 * because the engine closed, or to make room for a Meeting being recorded or processed.
 */
export type EmbedderStopReason = 'idle' | 'crashed' | 'closed' | 'paused' | 'timed-out'

export type EngineEvent =
  | {
      type: 'meeting-stage-changed'
      meetingId: string
      stage: MeetingStage
      reason?: string
    }
  | { type: 'meeting-deleted'; meetingId: string }
  /** The User moved the Meeting to the Trash: nothing shows it until it is restored. */
  | { type: 'meeting-trashed'; meetingId: string }
  /** The User took the Meeting out of the Trash: it shows again where it was. */
  | { type: 'meeting-restored'; meetingId: string }
  /**
   * The audio a Meeting kept was deleted under the audio retention Setting (it expired, or the
   * Setting was lowered); the Meeting stays, with `audioKeptAt` back to null.
   */
  | { type: 'meeting-audio-deleted'; meetingId: string }
  /** Auto-export wrote the Meeting's Markdown after its Summary. */
  | { type: 'meeting-exported'; meetingId: string; filePath: string }
  /** Auto-export could not write the file; the Meeting is still ready. */
  | { type: 'meeting-export-failed'; meetingId: string; reason: string }
  /**
   * A recording Channel delivered only zeros for a few seconds: usually a missing permission
   * or a broken capture. Raised once per silent stretch; audio with sound re-arms it.
   */
  | { type: 'channel-silent'; meetingId: string; channel: Channel }
  /**
   * Provisional Transcript Segments of the recording Meeting, as each short piece of a Channel's
   * audio is transcribed: Speaker "Me" (microphone) or "Others" (system audio), times from the
   * Meeting's start. A Segment already announced comes again, with the same id, when a word
   * split between two pieces is joined: the latest version of each id replaces the earlier one.
   * The Final Transcript replaces them all after the Meeting stops.
   */
  | { type: 'provisional-segments'; meetingId: string; segments: Segment[] }
  /**
   * The User marked a moment of the recording Meeting (Mark moment): `line` ("★ Marked at 0:42")
   * was added to its User Notes, on a line of its own at the end. A window editing those notes
   * adds the same line to what it shows, so its next save keeps the mark.
   */
  | { type: 'moment-marked'; meetingId: string; atMs: number; line: string }
  /**
   * The Segments of a ready Meeting can now be found by meaning (search by meaning indexed them).
   */
  | { type: 'meeting-indexed'; meetingId: string }
  | { type: 'embedder-started' }
  | { type: 'embedder-stopped'; reason: EmbedderStopReason }
  | { type: 'transcriber-started'; url: string }
  | { type: 'transcriber-stopped'; reason: TranscriberStopReason }

/** A moment the User marked during a live Meeting (Mark moment), as a line added to its User Notes. */
export interface MarkedMoment {
  /** Where on the Meeting's timeline (the transcripts' clock), in ms from its start. */
  atMs: number
  /** The line added to the User Notes, e.g. "★ Marked at 12:34". */
  line: string
}

/**
 * How the floating Provisional Transcript window shows itself during a call: the full window,
 * or the compact pill docked at the screen edge. Remembered between Meetings.
 */
export type FloatingWindowMode = 'full' | 'pill'

export type EngineEventListener = (event: EngineEvent) => void
