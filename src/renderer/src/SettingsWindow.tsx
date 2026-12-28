import { useEffect, useState } from 'react'
import type { ApiKeyStatus, Settings, SettingsState, VectorRetentionDays } from '../../engine/types'
import { AssistantSetting } from './AssistantSetting'
import { AutoExportSetting } from './AutoExportSetting'
import { CallDetectionSetting } from './CallDetectionSetting'
import { RecordingPermissions } from './RecordingPermissions'
import { ShortcutSetting } from './ShortcutSetting'
import { TranscriptionModelSetting } from './TranscriptionModelSetting'
import { YourNameSetting } from './YourNameSetting'
import { errorText } from './format'

/** Languages offered for Summaries, as the lowercase English names the engine stores. */
const LANGUAGES = ['english', 'portuguese', 'spanish', 'french', 'german', 'italian']

/**
 * What the form edits: everything but what the engine reports and would refuse, and Your name,
 * which YourNameSetting saves by itself (the form's Save must not send an older one back).
 */
const editableSettings = ({
  openRouterApiKey: _,
  vocabularyInPrompt: __,
  transcriptionModels: ___,
  knownCallApps: ____,
  userName: _____,
  ...settings
}: SettingsState): FormSettings => settings
type FormSettings = Omit<Settings, 'userName'>

/** Audio retention choices, in days; null keeps audio until the Meeting is deleted. */
const RETENTION_DAYS: (number | null)[] = [0, 7, 30, null]
/** How far back search by meaning reaches (Settings.vectorRetentionDays). */
const VECTOR_RETENTION_DAYS: VectorRetentionDays[] = [7, 14, 30]
/** A <select> value for a retention: the number of days, or "forever" for null. */
const FOREVER = 'forever'

const retentionLabel = (days: number | null): string =>
  days === null
    ? 'Keep until I delete the Meeting'
    : days === 0
      ? 'Delete right away'
      : `Keep for ${days} day${days === 1 ? '' : 's'}`

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * The Settings window: how to allow recording, summary provider and model, OpenRouter API key,
 * summary language, transcription model, Vocabulary, audio retention, echo removal, calls,
 * global shortcut, auto-export and how to let an assistant read the Meetings (MCP).
 */
export function SettingsWindow(): React.JSX.Element {
  const api = window.meetingCopilot
  const [settings, setSettings] = useState<SettingsState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    api.getSettings().then(setSettings, (error: unknown) => setLoadError(errorText(error)))
  }, [api])

  return (
    <main className="settings">
      {/* The window buttons sit in this row of the hidden title bar; it moves the window. */}
      <header className="toolbar">
        <h1>Settings</h1>
      </header>
      <div className="settings-body">
        <RecordingPermissions />
        <YourNameSetting />
        {loadError && <p className="error">Could not load the Settings: {loadError}</p>}
        {settings && <SummarySettings settings={settings} onSaved={setSettings} />}
        <AssistantSetting />
      </div>
    </main>
  )
}

function SummarySettings({
  settings,
  onSaved
}: {
  settings: SettingsState
  onSaved(settings: SettingsState): void
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [draft, setDraft] = useState<FormSettings>(() => editableSettings(settings))
  const [status, setStatus] = useState<{ saved: boolean; error: string | null }>({
    saved: false,
    error: null
  })

  const change = (changes: Partial<FormSettings>): void => {
    setDraft((current) => ({ ...current, ...changes }))
    setStatus({ saved: false, error: null })
  }

  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    try {
      const saved = await api.updateSettings(draft)
      setDraft(editableSettings(saved))
      onSaved(saved)
      setStatus({ saved: true, error: null })
    } catch (error) {
      setStatus({ saved: false, error: errorText(error) })
    }
  }

  const retentionChoices = RETENTION_DAYS.includes(draft.audioRetentionDays)
    ? RETENTION_DAYS
    : [...RETENTION_DAYS, draft.audioRetentionDays]

  const languages =
    draft.summaryLanguage && !LANGUAGES.includes(draft.summaryLanguage)
      ? [...LANGUAGES, draft.summaryLanguage]
      : LANGUAGES

  return (
    <form className="settings-form" onSubmit={save}>
      <fieldset>
        <legend>Summary provider</legend>
        <label className="choice">
          <input
            type="radio"
            name="provider"
            checked={draft.summaryProvider === 'openrouter'}
            onChange={() => change({ summaryProvider: 'openrouter' })}
          />
          OpenRouter
        </label>
        <label className="choice">
          <input
            type="radio"
            name="provider"
            checked={draft.summaryProvider === 'ollama'}
            onChange={() => change({ summaryProvider: 'ollama' })}
          />
          Ollama (offline, on this Mac)
        </label>

        {draft.summaryProvider === 'openrouter' ? (
          <>
            <label className="field">
              Model
              <input
                value={draft.openRouterModel}
                onChange={(event) => change({ openRouterModel: event.target.value })}
              />
            </label>
            <p className="hint">
              Only the transcript text is sent, and only to zero-data-retention endpoints of
              providers that do not collect data. This cannot be turned off.
            </p>
            <ApiKey status={settings.openRouterApiKey} onChanged={onSaved} />
          </>
        ) : (
          <>
            <label className="field">
              Base URL
              <input
                value={draft.ollamaBaseUrl}
                onChange={(event) => change({ ollamaBaseUrl: event.target.value })}
              />
            </label>
            <label className="field">
              Model
              <input
                value={draft.ollamaModel}
                onChange={(event) => change({ ollamaModel: event.target.value })}
              />
            </label>
            <p className="hint">Nothing leaves this Mac: the base URL must be on localhost.</p>
          </>
        )}
      </fieldset>

      <fieldset>
        <legend>Summary language</legend>
        <label className="field">
          Summary language
          <select
            value={draft.summaryLanguage ?? ''}
            onChange={(event) => change({ summaryLanguage: event.target.value || null })}
          >
            <option value="">Meeting&apos;s main language</option>
            {languages.map((language) => (
              <option key={language} value={language}>
                {capitalized(language)}
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      <fieldset>
        <legend>Transcription</legend>
        <TranscriptionModelSetting
          models={settings.transcriptionModels}
          picked={draft.transcriptionModel}
          onPick={(file) => change({ transcriptionModel: file })}
        />
        <label className="field">
          Vocabulary
          <textarea
            rows={5}
            placeholder={'One name or term per line, e.g.\nAna Beatriz\nKubernetes'}
            // Lines are kept as typed, blank ones too, so Enter starts a new line; the engine
            // trims them and drops the blank ones and repeats when saving.
            value={draft.vocabulary.join('\n')}
            onChange={(event) => change({ vocabulary: event.target.value.split('\n') })}
          />
        </label>
        <p className="hint">
          Names and terms (people, products, jargon) transcription should spell as written here.
        </p>
        <VocabularyLimit settings={settings} />
        <label className="field">
          Audio after the transcript
          <select
            value={draft.audioRetentionDays ?? FOREVER}
            onChange={(event) =>
              change({
                audioRetentionDays:
                  event.target.value === FOREVER ? null : Number(event.target.value)
              })
            }
          >
            {retentionChoices.map((days) => (
              <option key={days ?? FOREVER} value={days ?? FOREVER}>
                {retentionLabel(days)}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          What happens to a recorded Meeting&apos;s audio once its Final Transcript is done. It
          never leaves this Mac. Choosing a shorter time deletes audio already kept longer.
        </p>
        <label className="field">
          Search by meaning covers
          <select
            value={draft.vectorRetentionDays}
            onChange={(event) =>
              change({ vectorRetentionDays: Number(event.target.value) as VectorRetentionDays })
            }
          >
            {VECTOR_RETENTION_DAYS.map((days) => (
              <option key={days} value={days}>
                The last {days} days
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          Search also finds what recent Meetings said in other words, from data computed on this
          Mac; older Meetings are still found by their words, exported and read by assistants.
        </p>
        <label className="choice">
          <input
            type="checkbox"
            checked={draft.removeEcho}
            onChange={(event) => change({ removeEcho: event.target.checked })}
          />
          Remove the call’s echo from what I say
        </label>
        <p className="hint">
          With the call on speakers instead of headphones, the microphone picks up the others and
          their words would show up again as &quot;Me&quot;. Turn this off if what you say goes
          missing from your transcripts.
        </p>
      </fieldset>

      <fieldset>
        <legend>Calls</legend>
        <CallDetectionSetting draft={draft} saved={settings} onChange={change} />
      </fieldset>

      <fieldset>
        <legend>Global shortcut</legend>
        <ShortcutSetting />
        <p className="hint">Saved as soon as you change it.</p>
      </fieldset>

      <fieldset>
        <legend>Export</legend>
        <AutoExportSetting />
        <p className="hint">Saved as soon as you change it.</p>
        <label className="field">
          Context token budget
          <input
            type="number"
            min={1000}
            step={1000}
            value={Number.isNaN(draft.contextTokenBudget) ? '' : draft.contextTokenBudget}
            onChange={(event) => change({ contextTokenBudget: event.target.valueAsNumber })}
          />
        </label>
        <p className="hint">
          About how many tokens &quot;Copy as context&quot; fits several Meetings in. Past it, Final
          Transcripts are left out first, then User Notes, then Summaries, oldest Meetings first.
          150,000 suits an assistant with a 200k-token window.
        </p>
      </fieldset>

      <div className="settings-actions">
        <button type="submit">Save</button>
        {status.saved && <span role="status">Settings saved</span>}
      </div>
      {status.error && (
        <p role="alert" className="error">
          {status.error}
        </p>
      )}
    </form>
  )
}

/** Says which saved terms do not fit Whisper's prompt, when some do not. */
function VocabularyLimit({ settings }: { settings: SettingsState }): React.JSX.Element | null {
  const { vocabulary, vocabularyInPrompt: fitting } = settings
  if (fitting >= vocabulary.length) return null
  return (
    <p className="hint warning">
      Only the first {fitting} of {vocabulary.length} terms fit in Whisper&apos;s prompt: &quot;
      {vocabulary[fitting]}&quot; and the ones after it are not used. Put the terms that matter most
      first.
    </p>
  )
}

const apiKeyStatusText: Record<ApiKeyStatus, string> = {
  saved: 'Saved in the macOS Keychain.',
  environment: 'Using OPENROUTER_API_KEY from the environment. A key saved here takes its place.',
  missing: 'No API key: Summaries via OpenRouter will fail.'
}

/**
 * The OpenRouter API key goes one way: typed here, encrypted by the main process, and from then
 * on only its status comes back. Its buttons are not form submits, so it saves on its own.
 */
function ApiKey({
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
    <fieldset className="api-key">
      <legend>OpenRouter API key</legend>
      <p className="hint">{apiKeyStatusText[status]}</p>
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
            // Enter saves the key, not the rest of the form.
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
    </fieldset>
  )
}
