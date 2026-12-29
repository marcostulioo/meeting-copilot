import { useState } from 'react'
import type {
  Settings,
  SettingsState,
  SummaryTemplateId,
  VectorRetentionDays
} from '../../engine/types'
import { GROQ_DATA_CONTROLS_URL } from '../../engine/summary-provider'
import { ApiKeySetting } from './ApiKeySetting'
import { AutoExportSetting } from './AutoExportSetting'
import { CallDetectionSetting } from './CallDetectionSetting'
import {
  CheckboxSetting,
  RefusalText,
  SavedMark,
  SettingField,
  SettingGroup,
  TextSetting,
  useApply
} from './settings-apply'
import { ShortcutSetting } from './ShortcutSetting'
import { MarkShortcutSetting } from './MarkShortcutSetting'
import { TranscriptionModelSetting } from './TranscriptionModelSetting'

/** What every pane that edits Settings gets: the stored Settings and where to report changes. */
export interface PaneProps {
  settings: SettingsState
  onSaved(settings: SettingsState): void
}

/** Languages offered for Summaries, as the lowercase English names the engine stores. */
const LANGUAGES = ['english', 'portuguese', 'spanish', 'french', 'german', 'italian']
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

/** Days of audio a retention keeps, null (until deleted) being the longest. */
const retentionLength = (days: number | null): number => days ?? Number.POSITIVE_INFINITY

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** Applies a text Setting's change; rejects with the engine's reason, for the field to show. */
function useSave(onSaved: PaneProps['onSaved']): (changes: Partial<Settings>) => Promise<void> {
  const api = window.meetingCopilot
  return async (changes) => onSaved(await api.updateSettings(changes))
}

/** General: the global shortcut, how far search by meaning reaches, and export. */
export function GeneralPane({ settings, onSaved }: PaneProps): React.JSX.Element {
  const save = useSave(onSaved)
  const vectorRetention = useApply(onSaved)
  return (
    <>
      <SettingGroup title="Global shortcut">
        <ShortcutSetting />
        <MarkShortcutSetting />
      </SettingGroup>

      <SettingGroup title="Search">
        <SettingField
          label="Search by meaning covers"
          status={vectorRetention.status}
          hint="Search also finds what recent Meetings said in other words, from data computed on this Mac; older Meetings are still found by their words, exported and read by assistants."
        >
          {(control) => (
            <select
              {...control}
              value={settings.vectorRetentionDays}
              onChange={(event) =>
                void vectorRetention.apply({
                  vectorRetentionDays: Number(event.target.value) as VectorRetentionDays
                })
              }
            >
              {VECTOR_RETENTION_DAYS.map((days) => (
                <option key={days} value={days}>
                  The last {days} days
                </option>
              ))}
            </select>
          )}
        </SettingField>
      </SettingGroup>

      <SettingGroup title="Export">
        <AutoExportSetting />
        <TextSetting
          label="Context token budget"
          type="number"
          min={1000}
          step={1000}
          value={String(settings.contextTokenBudget)}
          onCommit={(text) =>
            save({ contextTokenBudget: text.trim() === '' ? Number.NaN : Number(text) })
          }
          hint={
            <>
              About how many tokens &quot;Copy as context&quot; fits several Meetings in. Past it,
              Final Transcripts are left out first, then User Notes, then Summaries, oldest Meetings
              first. 150,000 suits an assistant with a 200k-token window.
            </>
          }
        />
      </SettingGroup>
    </>
  )
}

/** Recording (under its permissions, which the window shows): the audio, and echo removal. */
export function RecordingPane({ settings, onSaved }: PaneProps): React.JSX.Element {
  const echo = useApply(onSaved)
  return (
    <>
      <SettingGroup title="Audio">
        <AudioRetention settings={settings} onSaved={onSaved} />
        <CheckboxSetting
          label="Remove the call’s echo from what I say"
          checked={settings.removeEcho}
          apply={echo}
          onChange={(on) => void echo.apply({ removeEcho: on })}
          hint={
            <>
              With the call on speakers instead of headphones, the microphone picks up the others
              and their words would show up again as &quot;Me&quot;. Turn this off if what you say
              goes missing from your transcripts.
            </>
          }
        />
      </SettingGroup>
    </>
  )
}

/**
 * Audio retention applies at once when it keeps audio longer; a shorter one deletes audio
 * already kept, which can't be undone, so it asks first, inline.
 */
function AudioRetention({ settings, onSaved }: PaneProps): React.JSX.Element {
  const retention = useApply(onSaved)
  // A shorter retention waiting for the User to confirm (undefined: none).
  const [shorter, setShorter] = useState<number | null | undefined>(undefined)
  const current = settings.audioRetentionDays
  const shown = shorter === undefined ? current : shorter
  const choices = RETENTION_DAYS.includes(current) ? RETENTION_DAYS : [...RETENTION_DAYS, current]

  function choose(days: number | null): void {
    if (retentionLength(days) < retentionLength(current)) {
      retention.clear()
      setShorter(days)
    } else {
      setShorter(undefined)
      void retention.apply({ audioRetentionDays: days })
    }
  }

  async function confirm(days: number | null): Promise<void> {
    if (await retention.apply({ audioRetentionDays: days })) setShorter(undefined)
  }

  return (
    <SettingField
      label="Audio after the transcript"
      status={retention.status}
      hint="What happens to a recorded Meeting's audio once its Final Transcript is done. It never leaves this Mac. Choosing a shorter time deletes audio already kept longer."
      extra={
        shorter !== undefined && (
          <div className="confirm-row" role="group" aria-label="Confirm the shorter time">
            <p className="hint warning">
              Audio kept longer than this is deleted now, from every Meeting. Their transcripts and
              Summaries stay.
            </p>
            <div className="confirm-actions">
              <button type="button" onClick={() => setShorter(undefined)}>
                Cancel
              </button>
              <button type="button" className="danger" onClick={() => void confirm(shorter)}>
                Delete older audio
              </button>
            </div>
          </div>
        )
      }
    >
      {(control) => (
        <select
          {...control}
          value={shown ?? FOREVER}
          onChange={(event) =>
            choose(event.target.value === FOREVER ? null : Number(event.target.value))
          }
        >
          {choices.map((days) => (
            <option key={days ?? FOREVER} value={days ?? FOREVER}>
              {retentionLabel(days)}
            </option>
          ))}
        </select>
      )}
    </SettingField>
  )
}

/** Transcription: the Whisper model and the Vocabulary. */
export function TranscriptionPane({ settings, onSaved }: PaneProps): React.JSX.Element {
  const save = useSave(onSaved)
  const model = useApply(onSaved)
  return (
    <>
      <SettingGroup title="Speech recognition">
        <TranscriptionModelSetting
          models={settings.transcriptionModels}
          picked={settings.transcriptionModel}
          onPick={(file) => void model.apply({ transcriptionModel: file })}
          status={<SavedMark status={model.status} />}
        />
        <RefusalText status={model.status} />
      </SettingGroup>

      <SettingGroup title="Names and terms">
        <TextSetting
          label="Vocabulary"
          multiline
          rows={5}
          placeholder={'One name or term per line, e.g.\nAna Beatriz\nKubernetes'}
          // The engine trims the lines and drops blank ones and repeats.
          value={settings.vocabulary.join('\n')}
          onCommit={(text) => save({ vocabulary: text.split('\n') })}
          hint="Names and terms (people, products, jargon) transcription should spell as written here. Applied when you leave the field."
          extra={<VocabularyLimit settings={settings} />}
        />
      </SettingGroup>
    </>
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

/** What the provider hints say leaves the Mac, before where it goes (README, Privacy). */
const SENT_TEXT =
  'Only the transcript text with Speaker names, your User Notes and the Summary template’s instructions are sent (for a Question, only it and the few passages found for it, with their Meeting’s title and date)'

/**
 * Why Groq waits for the box: Meeting Copilot cannot ask Groq whether Zero Data Retention is on,
 * so the User confirms it, and nothing is sent until then (fail closed).
 */
function GroqZdrHint({ confirmed }: { confirmed: boolean }): React.JSX.Element {
  const dataControls = (
    <a href={GROQ_DATA_CONTROLS_URL} target="_blank" rel="noreferrer">
      Data Controls
    </a>
  )
  if (confirmed) {
    return (
      <>
        Meeting Copilot cannot check this setting at Groq: if you turn Zero Data Retention off in
        the console ({dataControls}), untick this too.
      </>
    )
  }
  return (
    <span className="warning">
      Nothing is sent to Groq until you confirm you turned on Zero Data Retention in the Groq
      console (Settings › {dataControls}). Without it, Groq may keep requests for up to 30 days to
      look into abuse or errors.
    </span>
  )
}

/** Summary: the provider with its model (and key), and the language Summaries are written in. */
export function SummaryPane({ settings, onSaved }: PaneProps): React.JSX.Element {
  const save = useSave(onSaved)
  const provider = useApply(onSaved)
  const zdr = useApply(onSaved)
  const language = useApply(onSaved)
  const languages =
    settings.summaryLanguage && !LANGUAGES.includes(settings.summaryLanguage)
      ? [...LANGUAGES, settings.summaryLanguage]
      : LANGUAGES

  return (
    <>
      <SettingGroup title="Provider">
        <div className="setting-field">
          <div className="choice-row">
            <div role="radiogroup" aria-label="Summary provider" className="choices">
              <label className="choice">
                <input
                  type="radio"
                  name="provider"
                  checked={settings.summaryProvider === 'openrouter'}
                  onChange={() => void provider.apply({ summaryProvider: 'openrouter' })}
                />
                OpenRouter
              </label>
              <label className="choice">
                <input
                  type="radio"
                  name="provider"
                  checked={settings.summaryProvider === 'groq'}
                  onChange={() => void provider.apply({ summaryProvider: 'groq' })}
                />
                Groq
              </label>
              <label className="choice">
                <input
                  type="radio"
                  name="provider"
                  checked={settings.summaryProvider === 'ollama'}
                  onChange={() => void provider.apply({ summaryProvider: 'ollama' })}
                />
                Ollama (offline, on this Mac)
              </label>
            </div>
            <SavedMark status={provider.status} />
          </div>
          <RefusalText status={provider.status} />
        </div>

        {settings.summaryProvider === 'openrouter' ? (
          <TextSetting
            // A new field per provider, so a draft of one never shows in the other.
            key="openrouter-model"
            label="Model"
            value={settings.openRouterModel}
            onCommit={(text) => save({ openRouterModel: text })}
            hint={`${SENT_TEXT}, and only to zero-data-retention endpoints of providers that do not collect data. This cannot be turned off.`}
          />
        ) : settings.summaryProvider === 'groq' ? (
          <>
            <TextSetting
              key="groq-model"
              label="Model"
              value={settings.groqModel}
              onCommit={(text) => save({ groqModel: text })}
              hint={`${SENT_TEXT}, straight to Groq, which does not train on it and, with Zero Data Retention on, keeps none of it.`}
            />
            <CheckboxSetting
              label="I turned on Zero Data Retention in the Groq console"
              checked={settings.groqZdrConfirmed}
              apply={zdr}
              onChange={(on) => void zdr.apply({ groqZdrConfirmed: on })}
              hint={<GroqZdrHint confirmed={settings.groqZdrConfirmed} />}
            />
          </>
        ) : (
          <>
            <TextSetting
              label="Base URL"
              value={settings.ollamaBaseUrl}
              onCommit={(text) => save({ ollamaBaseUrl: text })}
              hint="Nothing leaves this Mac: the base URL must be on localhost."
            />
            <TextSetting
              key="ollama-model"
              label="Model"
              value={settings.ollamaModel}
              onCommit={(text) => save({ ollamaModel: text })}
            />
          </>
        )}
      </SettingGroup>

      {settings.summaryProvider === 'openrouter' && (
        <ApiKeySetting
          key="openrouter"
          provider="openrouter"
          status={settings.openRouterApiKey}
          onChanged={onSaved}
        />
      )}
      {settings.summaryProvider === 'groq' && (
        <ApiKeySetting
          key="groq"
          provider="groq"
          status={settings.groqApiKey}
          onChanged={onSaved}
        />
      )}

      <SettingGroup title="Language">
        <SettingField
          label="Summary language"
          status={language.status}
          hint="Applies to the next Summary."
        >
          {(control) => (
            <select
              {...control}
              value={settings.summaryLanguage ?? ''}
              onChange={(event) =>
                void language.apply({ summaryLanguage: event.target.value || null })
              }
            >
              <option value="">Meeting&apos;s main language</option>
              {languages.map((name) => (
                <option key={name} value={name}>
                  {capitalized(name)}
                </option>
              ))}
            </select>
          )}
        </SettingField>
      </SettingGroup>

      <SummaryTemplateSettings settings={settings} onSaved={onSaved} />
    </>
  )
}

/** The longest custom instructions the engine accepts (MAX_CUSTOM_INSTRUCTIONS_LENGTH). */
const MAX_CUSTOM_INSTRUCTIONS_LENGTH = 2_000

/**
 * Summary templates: the one new Meetings are summarized with, and the User's own instructions
 * for the Custom template. A Meeting can pick another next to its Regenerate button.
 */
function SummaryTemplateSettings({ settings, onSaved }: PaneProps): React.JSX.Element {
  const save = useSave(onSaved)
  const template = useApply(onSaved)
  const customReady = settings.customSummaryInstructions !== ''
  const chosen = settings.summaryTemplates.find((t) => t.id === settings.defaultSummaryTemplate)

  return (
    <SettingGroup title="Template">
      <SettingField
        label="Default template"
        status={template.status}
        hint={`${chosen ? `${chosen.description} ` : ''}Used for new Meetings; a Meeting can pick another next to Regenerate in its Summary.`}
      >
        {(control) => (
          <select
            {...control}
            value={settings.defaultSummaryTemplate}
            onChange={(event) =>
              void template.apply({
                defaultSummaryTemplate: event.target.value as SummaryTemplateId
              })
            }
          >
            {settings.summaryTemplates.map((each) => {
              const unwritten = each.id === 'custom' && !customReady
              return (
                <option key={each.id} value={each.id} disabled={unwritten}>
                  {unwritten ? `${each.name} (write the instructions below first)` : each.name}
                </option>
              )
            })}
          </select>
        )}
      </SettingField>
      <TextSetting
        label="Custom instructions"
        multiline
        rows={4}
        value={settings.customSummaryInstructions}
        placeholder="e.g. Focus on risks to the deadline and who raised them."
        onCommit={(text) => save({ customSummaryInstructions: text })}
        hint={`What the Custom template asks for, up to ${MAX_CUSTOM_INSTRUCTIONS_LENGTH.toLocaleString('en-US')} characters. They shape what the Summary looks for and how it reads; every item still cites what was said.`}
      />
    </SettingGroup>
  )
}

/** Calls: call detection and the call apps. */
export function CallsPane({ settings, onSaved }: PaneProps): React.JSX.Element {
  return <CallDetectionSetting settings={settings} onSaved={onSaved} />
}
