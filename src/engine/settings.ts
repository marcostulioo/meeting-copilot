import { DEFAULT_SUMMARY_MODEL, hostnameOf, isLocalUrl } from './summary-provider'
import type { Settings } from './types'

/** What a Setting is until the User changes it. */
export const DEFAULT_SETTINGS: Settings = {
  summaryProvider: 'openrouter',
  openRouterModel: DEFAULT_SUMMARY_MODEL,
  ollamaBaseUrl: 'http://localhost:11434/v1',
  ollamaModel: 'qwen3:8b',
  summaryLanguage: null
}

/** Stored values over the defaults; a value stored by an older version is ignored if unknown. */
export function settingsFrom(stored: Record<string, unknown>): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS }
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (key in stored) Object.assign(settings, { [key]: stored[key] })
  }
  return settings
}

const nonBlank =
  (what: string) =>
  (value: unknown): string => {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text === '') throw new Error(`${what} cannot be blank`)
    return text
  }

/**
 * Checks and normalizes each Setting a change may carry (values come from the renderer, so
 * they are not trusted to match the types). Each one throws a reason the User can read.
 */
const validators: { [K in keyof Settings]: (value: unknown) => Settings[K] } = {
  summaryProvider(value) {
    if (value !== 'openrouter' && value !== 'ollama') {
      throw new Error('The summary provider must be "openrouter" or "ollama"')
    }
    return value
  },
  openRouterModel: nonBlank('The OpenRouter model'),
  ollamaModel: nonBlank('The Ollama model'),
  ollamaBaseUrl(value) {
    const url = typeof value === 'string' ? value.trim() : ''
    const protocol = URL.canParse(url) ? new URL(url).protocol : null
    if (protocol !== 'http:' && protocol !== 'https:') {
      throw new Error(`The Ollama base URL is not a valid http(s) URL: ${String(value)}`)
    }
    // Only OpenRouter guarantees zero data retention; anything else must run on this Mac (ADR 0003).
    if (!isLocalUrl(url)) {
      throw new Error(
        `The Ollama base URL must point at this Mac (localhost), so transcript text stays here: ${hostnameOf(url)}`
      )
    }
    return url
  },
  summaryLanguage(value) {
    if (value === null) return null
    if (typeof value !== 'string') throw new Error('The summary language must be text or null')
    const language = value.trim().toLowerCase()
    if (language === '') {
      throw new Error('The summary language cannot be blank; use null for the Meeting language')
    }
    return language
  }
}

/** Validates a change to Settings as a whole: one bad value refuses all of it. */
export function validateSettingsChange(changes: Record<string, unknown>): Partial<Settings> {
  const valid: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(validators, key)) throw new Error(`Unknown Setting: ${key}`)
    valid[key] = validators[key as keyof Settings](value)
  }
  return valid as Partial<Settings>
}
