import type { MeetingStage, SummaryProviderName } from '../../engine/types'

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
  ollama: 'Ollama'
}

/** Shown until the Meeting gets a generated title. */
export const UNTITLED = 'Untitled Meeting'

/** The message of an error thrown by the preload API (or the error itself, as text). */
export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
