import { useEffect, useState } from 'react'
import type { ExportSettings } from '../../engine/types'
import { errorText } from './format'
import { SavedMark } from './settings-apply'

/**
 * Turns automatic export after each Summary on or off and picks its folder, applied at once with
 * the same inline confirmation as the other Settings. Self-contained: it reads and saves the
 * setting through the preload API.
 */
export function AutoExportSetting(): React.JSX.Element {
  const api = window.meetingCopilot
  const [settings, setSettings] = useState<ExportSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let current = true
    void api.getExportSettings().then((saved) => current && setSettings(saved))
    return () => {
      current = false
    }
  }, [api])

  async function save(next: ExportSettings): Promise<void> {
    setError(null)
    setSaved(false)
    try {
      await api.setExportSettings(next)
      setSettings(next)
      setSaved(true)
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  /** The folder the User picks, or null when they cancel. */
  const chooseFolder = (): Promise<string | null> => api.chooseExportFolder()

  async function toggle(autoExport: boolean): Promise<void> {
    if (!settings) return
    // The first time it is turned on there is no folder yet: ask for one.
    const folder = autoExport && !settings.folder ? await chooseFolder() : settings.folder
    if (autoExport && !folder) return
    await save({ autoExport, folder })
  }

  async function changeFolder(): Promise<void> {
    const folder = await chooseFolder()
    if (folder && settings) await save({ ...settings, folder })
  }

  return (
    <section className="auto-export" aria-label="Auto-export">
      <label>
        <input
          type="checkbox"
          checked={settings?.autoExport ?? false}
          disabled={!settings}
          onChange={(event) => void toggle(event.target.checked)}
        />
        Export each Meeting after its Summary
      </label>
      <SavedMark status={saved ? { state: 'saved' } : { state: 'idle' }} />
      {settings?.autoExport && settings.folder && (
        <p className="auto-export-folder">
          <span>Exporting to {settings.folder}</span>
          <button type="button" className="link-button" onClick={changeFolder}>
            Change folder…
          </button>
        </p>
      )}
      {error && <p className="error">Could not save the setting: {error}</p>}
    </section>
  )
}
