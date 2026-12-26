import { useEffect, useState } from 'react'
import type { KnownCallApp, Settings, SettingsState } from '../../engine/types'
import type { CallDetectionStatus } from '../../shared/ipc'

type CallSettings = Pick<Settings, 'offerToRecordCalls' | 'stopWhenCallEnds' | 'callApps'>

const sameBundleId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/**
 * "Calls" in Settings: offering to record when a call starts, stopping when it ends, and the
 * apps that count as calls (by bundle id, named when known). Edits the form's draft; the
 * Settings form saves them. The helper's state is read again after every save.
 */
export function CallDetectionSetting({
  draft,
  saved,
  onChange
}: {
  draft: CallSettings
  /** The Settings as last saved: the helper follows these, not the draft. */
  saved: SettingsState
  onChange(changes: Partial<CallSettings>): void
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [status, setStatus] = useState<CallDetectionStatus | null>(null)
  const [adding, setAdding] = useState('')

  useEffect(() => {
    api.getCallDetectionStatus().then(setStatus, () => setStatus(null))
  }, [api, saved])

  const listed = (bundleId: string): boolean =>
    draft.callApps.some((app) => sameBundleId(app, bundleId))
  const add = (bundleId: string): void => {
    const app = bundleId.trim()
    setAdding('')
    if (app !== '' && !listed(app)) onChange({ callApps: [...draft.callApps, app] })
  }
  const remove = (bundleId: string): void =>
    onChange({ callApps: draft.callApps.filter((app) => app !== bundleId) })
  const recent = (status?.recentMicrophoneApps ?? []).filter((app) => !listed(app.bundleId))

  return (
    <>
      <label className="choice">
        <input
          type="checkbox"
          checked={draft.offerToRecordCalls}
          onChange={(event) => onChange({ offerToRecordCalls: event.target.checked })}
        />
        Offer to record when a call starts
      </label>
      <p className="hint">
        When one of the apps below starts using the microphone, a notification offers to record the
        call. It never records on its own. A browser counts after 20 seconds on the microphone, so
        voice search and dictation don&apos;t.
      </p>
      <label className="choice">
        <input
          type="checkbox"
          checked={draft.stopWhenCallEnds}
          onChange={(event) => onChange({ stopWhenCallEnds: event.target.checked })}
        />
        Stop recording when the call ends
      </label>
      <p className="hint">
        Stops a Meeting that recorded a call once the call app has used neither the microphone nor
        the speakers for 30 seconds, or the microphone for 10 minutes. A Meeting with no call in it
        is never stopped.
      </p>
      <HelperStatus status={status} saved={saved} />

      <ul className="call-apps" aria-label="Call apps">
        {draft.callApps.map((bundleId) => {
          const name = knownName(saved.knownCallApps, bundleId)
          return (
            <li key={bundleId}>
              {name && <span>{name}</span>} <code>{bundleId}</code>
              <button
                type="button"
                aria-label={`Remove ${name ?? bundleId}`}
                onClick={() => remove(bundleId)}
              >
                Remove
              </button>
            </li>
          )
        })}
      </ul>
      <div className="call-apps-add">
        <input
          aria-label="Add a call app by bundle id"
          placeholder="Bundle id, e.g. net.whatsapp.WhatsApp"
          value={adding}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            // Enter adds the app, not save the whole form.
            event.preventDefault()
            add(adding)
          }}
        />
        <button type="button" disabled={adding.trim() === ''} onClick={() => add(adding)}>
          Add
        </button>
      </div>
      {recent.length > 0 && (
        <p className="hint">
          Used the microphone recently:{' '}
          {recent.map((app) => (
            <button key={app.bundleId} type="button" onClick={() => add(app.bundleId)}>
              Add {app.name}
            </button>
          ))}
        </p>
      )}
    </>
  )
}

const knownName = (known: KnownCallApp[], bundleId: string): string | undefined =>
  known.find((app) => sameBundleId(app.bundleId, bundleId))?.name

function HelperStatus({
  status,
  saved
}: {
  status: CallDetectionStatus | null
  saved: SettingsState
}): React.JSX.Element | null {
  const watcher = status?.watcher
  if (watcher?.state === 'unavailable') {
    return <p className="hint warning">Call detection is unavailable: {watcher.reason}</p>
  }
  if (watcher?.state === 'failed') {
    return <p className="hint warning">Call detection stopped: {watcher.reason}</p>
  }
  if (watcher?.state === 'starting') return <p className="hint">Starting call detection…</p>
  if (watcher?.state === 'running') {
    return (
      <p className="hint">
        Watching for calls. A small helper (under 10 MB) runs while this is on; it only sees which
        apps use audio, never the audio itself.
      </p>
    )
  }
  if (saved.stopWhenCallEnds && !saved.offerToRecordCalls) {
    return (
      <p className="hint">The helper that sees the call end runs only while a Meeting records.</p>
    )
  }
  return null
}
