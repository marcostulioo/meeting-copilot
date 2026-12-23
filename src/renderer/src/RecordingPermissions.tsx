import { useState } from 'react'
import type { Channel } from '../../engine/types'
import { PRIVACY_PANE } from '../../shared/ipc'
import { errorText } from './format'

const PERMISSIONS: { channel: Channel; name: string; why: string }[] = [
  { channel: 'microphone', name: 'Microphone', why: 'what you say' },
  { channel: 'system', name: 'System Audio Recording', why: 'everyone else in the Meeting' }
]

/**
 * How to allow the two macOS permissions recording needs, with a button that opens each
 * System Settings pane. The menu bar warnings about a missing permission lead here.
 */
export function RecordingPermissions(): React.JSX.Element {
  const api = window.meetingCopilot
  const [error, setError] = useState<string | null>(null)

  async function open(channel: Channel): Promise<void> {
    setError(null)
    try {
      await api.openPrivacySettings(channel)
    } catch (failure) {
      setError(`Could not open System Settings: ${errorText(failure)}`)
    }
  }

  return (
    <section className="permissions" aria-labelledby="permissions-heading">
      <h2 id="permissions-heading">Recording permissions</h2>
      <p className="hint">
        macOS asks the first time a Meeting starts. If you said no, or the menu bar warns that a
        permission is missing, turn Meeting Copilot on in System Settings, then start the Meeting
        again.
      </p>
      <ul>
        {PERMISSIONS.map(({ channel, name, why }) => (
          <li key={channel}>
            <p>
              <strong>{name}</strong>, for {why}: System Settings › {PRIVACY_PANE[channel]}.
            </p>
            <button type="button" onClick={() => void open(channel)}>
              Open {name} settings
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  )
}
