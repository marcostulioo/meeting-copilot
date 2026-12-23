// Public interface of the Meeting engine. Nothing in here may depend on Electron.
export {
  createMeetingEngine,
  DEFAULT_CLUSTERING_THRESHOLD,
  IMPORTABLE_EXTENSIONS
} from './meeting-engine'
export type {
  DiarizationOptions,
  MeetingEngine,
  MeetingEngineOptions,
  SecretEncryptor
} from './meeting-engine'
export type { DiarizationProcess, StartDiarizationProcess } from './diarizer'
export { renderCopyableText, renderMeetingMarkdown } from './markdown-export'
export { DEFAULT_SUMMARY_MODEL } from './summary-provider'
export { DEFAULT_GLOBAL_SHORTCUT, normalizeShortcut } from './shortcut'
export type * from './types'
