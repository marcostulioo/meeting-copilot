import { DEFAULT_CONTEXT_TOKEN_BUDGET } from './markdown-export'
import { DEFAULT_CALL_APPS, parseCallApps } from './call-apps'
import {
  DEFAULT_GROQ_MODEL,
  DEFAULT_SUMMARY_MODEL,
  hostnameOf,
  isLocalUrl
} from './summary-provider'
import { parseCustomInstructions, parseSummaryTemplateId } from './summary-templates'
import type { Settings, VectorRetentionDays } from './types'
import { parseTranscriptionModel } from './transcription-models'
import { parseUserName } from './user-name'
import { parseVocabulary } from './vocabulary'

/** What a Setting is until the User changes it. */
export const DEFAULT_SETTINGS: Settings = {
  summaryProvider: 'openrouter',
  openRouterModel: DEFAULT_SUMMARY_MODEL,
  groqModel: DEFAULT_GROQ_MODEL,
  groqZdrConfirmed: false,
  ollamaBaseUrl: 'http://localhost:11434/v1',
  ollamaModel: 'qwen3:8b',
  summaryLanguage: null,
  vocabulary: [],
  audioRetentionDays: 0,
  transcriptionModel: null,
  removeEcho: true,
  contextTokenBudget: DEFAULT_CONTEXT_TOKEN_BUDGET,
  offerToRecordCalls: false,
  stopWhenCallEnds: false,
  callApps: [...DEFAULT_CALL_APPS],
  vectorRetentionDays: 30,
  userName: '',
  defaultSummaryTemplate: 'default',
  customSummaryInstructions: ''
}

/** How long search by meaning covers a Meeting, in days. */
export const VECTOR_RETENTION_CHOICES: readonly VectorRetentionDays[] = [7, 14, 30]

/** The context token budget's range: a short Meeting's Summary up to the largest context windows. */
const MIN_CONTEXT_TOKENS = 1_000
const MAX_CONTEXT_TOKENS = 2_000_000

/** Ten years: longer than that is keeping it, which null says. */
const MAX_RETENTION_DAYS = 3650

/** Trims `value` and throws "<what> cannot be blank" when nothing is left (or it is not text). */
export const nonBlank =
  (what: string) =>
  (value: unknown): string => {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text === '') throw new Error(`${what} cannot be blank`)
    return text
  }

/** Accepts only true or false, else throws "<what> must be on or off (true or false)". */
const onOff =
  (what: string) =>
  (value: unknown): boolean => {
    if (typeof value !== 'boolean') throw new Error(`${what} must be on or off (true or false)`)
    return value
  }

/**
 * Checks and normalizes each Setting a change may carry (values come from the renderer, so
 * they are not trusted to match the types). Each one throws a reason the User can read.
 */
const validators: { [K in keyof Settings]: (value: unknown) => Settings[K] } = {
  summaryProvider(value) {
    if (value !== 'openrouter' && value !== 'groq' && value !== 'ollama') {
      throw new Error('The summary provider must be "openrouter", "groq" or "ollama"')
    }
    return value
  },
  openRouterModel: nonBlank('The OpenRouter model'),
  groqModel: nonBlank('The Groq model'),
  groqZdrConfirmed: onOff('Confirming Zero Data Retention in the Groq console'),
  ollamaModel: nonBlank('The Ollama model'),
  ollamaBaseUrl(value) {
    const url = typeof value === 'string' ? value.trim() : ''
    const protocol = URL.canParse(url) ? new URL(url).protocol : null
    if (protocol !== 'http:' && protocol !== 'https:') {
      throw new Error(`The Ollama base URL is not a valid http(s) URL: ${String(value)}`)
    }
    // Only OpenRouter and Groq (confirmed ZDR) are remote; Ollama must run on this Mac (ADR 0003).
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
    // It goes into the summary prompt, so only a short name made of words is accepted.
    if (language.length > 40 || !/^[a-z]+( [a-z]+)*$/.test(language)) {
      throw new Error('The summary language must be a language name in letters, e.g. "portuguese"')
    }
    return language
  },
  vocabulary: parseVocabulary,
  audioRetentionDays(value) {
    if (value === null) return null
    if (
      !Number.isInteger(value) ||
      (value as number) < 0 ||
      (value as number) > MAX_RETENTION_DAYS
    ) {
      throw new Error(
        `Audio retention must be a whole number of days from 0 to ${MAX_RETENTION_DAYS}, or null to keep audio`
      )
    }
    return value as number
  },
  transcriptionModel: parseTranscriptionModel,
  removeEcho: onOff('Echo removal'),
  contextTokenBudget(value) {
    if (
      !Number.isInteger(value) ||
      (value as number) < MIN_CONTEXT_TOKENS ||
      (value as number) > MAX_CONTEXT_TOKENS
    ) {
      throw new Error(
        `The context token budget must be a whole number of tokens from ${MIN_CONTEXT_TOKENS.toLocaleString('en-US')} to ${MAX_CONTEXT_TOKENS.toLocaleString('en-US')}`
      )
    }
    return value as number
  },
  offerToRecordCalls: onOff('Offering to record calls'),
  stopWhenCallEnds: onOff('Stopping when the call ends'),
  callApps: parseCallApps,
  vectorRetentionDays(value) {
    if (!VECTOR_RETENTION_CHOICES.includes(value as VectorRetentionDays)) {
      throw new Error(
        `Search by meaning covers ${VECTOR_RETENTION_CHOICES.join(', ')} days, not ${String(value)}`
      )
    }
    return value as VectorRetentionDays
  },
  userName: parseUserName,
  defaultSummaryTemplate: parseSummaryTemplateId,
  customSummaryInstructions: parseCustomInstructions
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

/**
 * Stored values over the defaults. Each is checked again, so a key an older version stored or a
 * value that no longer passes its check falls back to the default instead of reaching a provider.
 */
export function settingsFrom(stored: Record<string, unknown>): Settings {
  const settings: Settings = { ...DEFAULT_SETTINGS }
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (!(key in stored)) continue
    try {
      Object.assign(settings, { [key]: validators[key](stored[key]) })
    } catch {
      // Keep the default.
    }
  }
  return settings
}
