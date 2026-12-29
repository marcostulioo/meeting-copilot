import { useState } from 'react'
import type { ApiKeyStatus, SettingsState } from '../../engine/types'
import { errorText } from './format'

/** The providers that take an API key, and how the window names and saves each one. */
const KEYED_PROVIDERS = {
  openrouter: {
    label: 'OpenRouter',
    variable: 'OPENROUTER_API_KEY',
    placeholder: 'sk-or-…',
    save: (key: string) => window.meetingCopilot.saveOpenRouterApiKey(key),
    remove: () => window.meetingCopilot.removeOpenRouterApiKey()
  },
  groq: {
    label: 'Groq',
    variable: 'GROQ_API_KEY',
    placeholder: 'gsk_…',
    save: (key: string) => window.meetingCopilot.saveGroqApiKey(key),
    remove: () => window.meetingCopilot.removeGroqApiKey()
  }
} as const

export type KeyedProvider = keyof typeof KEYED_PROVIDERS

const statusText = (status: ApiKeyStatus, provider: KeyedProvider): string => {
  const { label, variable } = KEYED_PROVIDERS[provider]
  if (status === 'saved') return 'Saved in the macOS Keychain.'
  if (status === 'environment') {
    return `Using ${variable} from the environment. A key saved here takes its place.`
  }
  return `No API key: Summaries via ${label} will fail.`
}

/**
 * A provider's API key goes one way: typed here, encrypted by the main process, and from then
 * on only its status comes back. Unlike the other Settings it keeps an explicit save (button or
 * Enter): a half-typed secret is never sent on its own.
 */
export function ApiKeySetting({
  provider,
  status,
  onChanged
}: {
  provider: KeyedProvider
  status: ApiKeyStatus
  onChanged(settings: SettingsState): void
}): React.JSX.Element {
  const { label, placeholder, save: saveKey, remove } = KEYED_PROVIDERS[provider]
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<SettingsState>): Promise<void> {
    setError(null)
    try {
      onChanged(await action())
      setKey('')
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  const save = (): Promise<void> => run(() => saveKey(key))

  return (
    <fieldset className="setting-group api-key">
      <legend>{label} API key</legend>
      <div className="setting-group-body">
        <p className={status === 'missing' ? 'hint warning' : 'hint'}>
          {statusText(status, provider)}
        </p>
        <div className="api-key-row">
          <input
            type="password"
            aria-label={`${label} API key`}
            autoComplete="off"
            placeholder={status === 'saved' ? 'Replace the saved key' : placeholder}
            value={key}
            onChange={(event) => setKey(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              if (key.trim() !== '') void save()
            }}
          />
          <button type="button" disabled={key.trim() === ''} onClick={save}>
            Save key
          </button>
          {status === 'saved' && (
            <button type="button" onClick={() => run(remove)}>
              Remove key
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    </fieldset>
  )
}
