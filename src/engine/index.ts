// Public interface of the Meeting engine. Nothing in here may depend on Electron.
export {
  createMeetingEngine,
  DEFAULT_CLUSTERING_THRESHOLD,
  IMPORTABLE_EXTENSIONS
} from './meeting-engine'
export type {
  DiarizationOptions,
  EmbeddingOptions,
  MeetingEngine,
  MeetingEngineOptions,
  SecretEncryptor
} from './meeting-engine'
export { DEFAULT_CALL_APPS, KNOWN_CALL_APPS, knownCallApp, sameBundleId } from './call-apps'
export type { DiarizationProcess, StartDiarizationProcess } from './diarizer'
export type { EmbeddingProcess, StartEmbeddingProcess } from './embedder'
export {
  DEEP_LINK_PROTOCOL,
  deepLinkInArgv,
  deepLinkTarget,
  meetingLink,
  parseMeetingLink
} from './deep-link'
export type { DeepLinkRefusal, DeepLinkTarget, MeetingLink } from './deep-link'
export { dropEchoes, ECHO_RULE, echoSimilarity, isEcho } from './echo'
export type { EchoRule, EchoSimilarity, TimedText } from './echo'
export {
  DEFAULT_CONTEXT_TOKEN_BUDGET,
  estimateTokens,
  renderContext,
  renderCopyableText,
  renderMeetingMarkdown
} from './markdown-export'
export { markedMoments } from './marked-moments'
export { groupTurns } from './turns'
export type { Turn } from './turns'
export type { MarkedMoment } from './marked-moments'
// Read-only access for processes outside the app (the MCP server).
export { openMeetingReader } from './meeting-reader'
export type { MeetingReader, StoredActionItem } from './meeting-reader'
export { DATABASE_FILE } from './store'
export { canTrash, TRASH_RETENTION_DAYS } from './trash'
export {
  DEFAULT_GROQ_MODEL,
  DEFAULT_SUMMARY_MODEL,
  GROQ_DATA_CONTROLS_URL
} from './summary-provider'
export {
  DEFAULT_GLOBAL_SHORTCUT,
  DEFAULT_MARK_SHORTCUT,
  normalizeShortcut,
  shortcutSymbols
} from './shortcut'
// Which known Whisper models are downloaded, e.g. for a first-run check.
export { downloadCommand, listTranscriptionModels } from './transcription-models'
export { defaultWhisperServerPath } from './whisper-server-path'
export type * from './types'
