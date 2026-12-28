import { useState } from 'react'
import type { ApiKeyStatus, SettingsState } from '../../engine/types'
import { errorText } from './format'

const apiKeyStatusText: Record<ApiKeyStatus, string> = {
  saved: 'Saved in the macOS Keychain.',
  environment: 'Using OPENROUTER_API_KEY from the environment. A key saved here takes its place.',
  missing: 'No API key: Summaries via OpenRouter will fail.'
}

/**
 * The OpenRouter API key goes one way: typed here, encrypted by the main process, and from then
 * on only its status comes back. Unlike the other Settings it keeps an explicit save (button or
 * Enter): a half-typed secret is never sent on its own.
 */
export function ApiKeySetting({
  status,
  onChanged
}: {
  status: ApiKeyStatus
  onChanged(settings: SettingsState): void
}): React.JSX.Element {
  const api = window.meetingCopilot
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

  const save = (): Promise<void> => run(() => api.saveOpenRouterApiKey(key))

  return (
    <fieldset className="setting-group api-key">
      <legend>OpenRouter API key</legend>
      <div className="setting-group-body">
        <p className={status === 'missing' ? 'hint warning' : 'hint'}>{apiKeyStatusText[status]}</p>
        <div className="api-key-row">
          <input
            type="password"
            aria-label="OpenRouter API key"
            autoComplete="off"
            placeholder={status === 'saved' ? 'Replace the saved key' : 'sk-or-…'}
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
            <button type="button" onClick={() => run(() => api.removeOpenRouterApiKey())}>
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
