import { useState } from 'react'
import type { Channel } from '../../engine/types'
import { errorText } from './format'

const PERMISSIONS: { channel: Channel; name: string; where: string; why: string }[] = [
  {
    channel: 'microphone',
    name: 'Microphone',
    where: 'Privacy & Security › Microphone',
    why: 'what you say'
  },
  {
    channel: 'system',
    name: 'System Audio Recording',
    where: 'Privacy & Security › Screen & System Audio Recording › System Audio Recording Only',
    why: 'what the others say, from the call app'
  }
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
        {PERMISSIONS.map(({ channel, name, where, why }) => (
          <li key={channel}>
            <p>
              <strong>{name}</strong>, for {why}: System Settings › {where}.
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
