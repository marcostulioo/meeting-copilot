import { useEffect, useRef, useState } from 'react'
import type { SettingsState } from '../../engine/types'
import { SETTINGS_PANES, type SettingsPane } from '../../shared/ipc'
import { AssistantSetting } from './AssistantSetting'
import { errorText } from './format'
import { useNavigation } from './navigation'
import { RecordingPermissions } from './RecordingPermissions'
import { PaneIcon } from './settings-icons'
import { YourNameSetting } from './YourNameSetting'
import {
  CallsPane,
  GeneralPane,
  RecordingPane,
  SummaryPane,
  TranscriptionPane,
  type PaneProps
} from './SettingsPanes'

const PANE_TITLES: Record<SettingsPane, string> = {
  general: 'General',
  recording: 'Recording',
  transcription: 'Transcription',
  summary: 'Summary',
  calls: 'Calls',
  assistant: 'Assistant'
}

/** The panes that edit Settings, shown once the Settings are loaded. */
const SETTINGS_PANE_VIEWS: Record<
  Exclude<SettingsPane, 'assistant'>,
  (props: PaneProps) => React.JSX.Element
> = {
  general: GeneralPane,
  recording: RecordingPane,
  transcription: TranscriptionPane,
  summary: SummaryPane,
  calls: CallsPane
}

/**
 * The Settings window, in the System Settings style: a sidebar of panes (General, Recording,
 * Transcription, Summary, Calls, Assistant) on the window's sidebar material, and the picked
 * pane beside it. There is no Save button: each change applies as it is made, with an inline
 * confirmation or the reason it was refused; only the OpenRouter API key is saved explicitly.
 * The main process may open it at a pane (a missing permission opens Recording).
 */
export function SettingsWindow(): React.JSX.Element {
  const api = window.meetingCopilot
  const [settings, setSettings] = useState<SettingsState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [pane, setPane] = useState<SettingsPane>('general')
  const tabs = useRef(new Map<SettingsPane, HTMLButtonElement>())

  useEffect(() => {
    api.getSettings().then(setSettings, (error: unknown) => setLoadError(errorText(error)))
  }, [api])

  useNavigation((navigation) => {
    if (navigation.type === 'settings-pane') setPane(navigation.pane)
  })

  /** Moves to another pane from the keyboard, as in a sidebar list: focus follows. */
  function onKeyDown(event: React.KeyboardEvent): void {
    const index = SETTINGS_PANES.indexOf(pane)
    const last = SETTINGS_PANES.length - 1
    const next: Record<string, number> = {
      ArrowDown: index === last ? 0 : index + 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last
    }
    if (!(event.key in next)) return
    event.preventDefault()
    const target = SETTINGS_PANES[next[event.key]]
    setPane(target)
    tabs.current.get(target)?.focus()
  }

  const title = PANE_TITLES[pane]

  return (
    <div className="settings-window">
      <nav className="settings-sidebar">
        {/* The window buttons sit in this row of the hidden title bar; it moves the window. */}
        <div className="toolbar" />
        <div
          role="tablist"
          aria-label="Settings"
          aria-orientation="vertical"
          className="pane-list"
          onKeyDown={onKeyDown}
        >
          {SETTINGS_PANES.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={id === pane}
              aria-controls={`pane-${id}`}
              tabIndex={id === pane ? 0 : -1}
              className="pane-tab"
              ref={(element) => {
                if (element) tabs.current.set(id, element)
                else tabs.current.delete(id)
              }}
              onClick={() => setPane(id)}
            >
              <PaneIcon pane={id} />
              <span>{PANE_TITLES[id]}</span>
            </button>
          ))}
        </div>
      </nav>
      <div className="settings-content">
        <header className="toolbar">
          <h1>{title}</h1>
        </header>
        <main
          className="settings-pane"
          role="tabpanel"
          id={`pane-${pane}`}
          aria-labelledby={`tab-${pane}`}
          // A new pane starts scrolled to the top, with its own drafts.
          key={pane}
        >
          {/* These read and save on their own, so they show even when the Settings can't be read. */}
          {pane === 'general' && <YourNameSetting />}
          {pane === 'recording' && <RecordingPermissions />}
          {pane === 'assistant' ? (
            <AssistantSetting />
          ) : settings ? (
            renderPane(pane, { settings, onSaved: setSettings })
          ) : (
            loadError && <p className="error">Could not load the Settings: {loadError}</p>
          )}
        </main>
      </div>
    </div>
  )
}

function renderPane(pane: Exclude<SettingsPane, 'assistant'>, props: PaneProps): React.JSX.Element {
  const Pane = SETTINGS_PANE_VIEWS[pane]
  return <Pane {...props} />
}
