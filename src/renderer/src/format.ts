import type { ContextCopy, MeetingStage, SummaryProviderName } from '../../engine/types'

/** 83_000 → "1:23", 3_723_000 → "1:02:03". */
export function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

export function formatDuration(ms: number | null): string {
  return ms === null ? '—' : formatTimestamp(ms)
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export const stageLabel: Record<MeetingStage, string> = {
  recording: 'Recording',
  interrupted: 'Interrupted',
  transcribing: 'Transcribing',
  'separating-speakers': 'Separating Speakers',
  summarizing: 'Summarizing',
  ready: 'Ready',
  failed: 'Failed'
}

export const providerLabel: Record<SummaryProviderName, string> = {
  openrouter: 'OpenRouter',
  groq: 'Groq',
  ollama: 'Ollama'
}

/** Shown until the Meeting gets a generated title. */
export const UNTITLED = 'Untitled Meeting'

/**
 * What `ipcRenderer.invoke` puts before the message of an error thrown in the main process:
 * "Error invoking remote method '<channel>': " and the error's class name, e.g. "Error: ".
 */
const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']*': (?:[\w$]*Error: )?/

/**
 * The message of an error thrown by the preload API (or the error itself, as text), as the engine
 * wrote it: without the prefix Electron adds when the error crosses from the main process.
 */
export const errorText = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).replace(IPC_ERROR_PREFIX, '')

/**
 * What "Copy as context" says once the Meetings are on the clipboard, e.g. "Copied 2 Meetings
 * as context (about 9,000 tokens), 1 shortened to fit the 4,000-token budget".
 */
export function contextCopiedText(fit: ContextCopy): string {
  const number = (n: number): string => n.toLocaleString('en-US')
  const what = fit.meetingCount === 1 ? 'Copied' : `Copied ${fit.meetingCount} Meetings`
  const shortened =
    fit.trimmedMeetings === 0
      ? ''
      : `, ${fit.meetingCount === 1 ? '' : `${fit.trimmedMeetings} `}shortened to fit the ${number(fit.tokenBudget)}-token budget`
  return `${what} as context (about ${number(fit.tokenEstimate)} tokens)${shortened}`
}
