import { useEffect, useState } from 'react'
import type { KnownCallApp, SettingsState } from '../../engine/types'
import type { CallDetectionStatus } from '../../shared/ipc'
import { CheckboxSetting, RefusalText, SavedMark, SettingGroup, useApply } from './settings-apply'

const sameBundleId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/**
 * The Calls pane: offering to record when a call starts, stopping when it ends, and the apps
 * that count as calls (by bundle id, named when known). Each change applies at once; the
 * helper's state is read again after every change.
 */
export function CallDetectionSetting({
  settings,
  onSaved
}: {
  settings: SettingsState
  onSaved(settings: SettingsState): void
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [status, setStatus] = useState<CallDetectionStatus | null>(null)
  const [adding, setAdding] = useState('')
  const offer = useApply(onSaved)
  const stop = useApply(onSaved)
  const apps = useApply(onSaved)

  useEffect(() => {
    api.getCallDetectionStatus().then(setStatus, () => setStatus(null))
  }, [api, settings])

  const listed = (bundleId: string): boolean =>
    settings.callApps.some((app) => sameBundleId(app, bundleId))
  const add = async (bundleId: string): Promise<void> => {
    const app = bundleId.trim()
    if (app === '' || listed(app)) {
      setAdding('')
      return
    }
    // A refused bundle id stays in the field, with the reason under it, to be fixed.
    if (await apps.apply({ callApps: [...settings.callApps, app] })) setAdding('')
  }
  const remove = (bundleId: string): void =>
    void apps.apply({ callApps: settings.callApps.filter((app) => app !== bundleId) })
  const recent = (status?.recentMicrophoneApps ?? []).filter((app) => !listed(app.bundleId))

  return (
    <>
      <SettingGroup title="When a call starts or ends">
        <CheckboxSetting
          label="Offer to record when a call starts"
          checked={settings.offerToRecordCalls}
          apply={offer}
          onChange={(on) => void offer.apply({ offerToRecordCalls: on })}
          hint={
            <>
              When one of the call apps starts using the microphone, a notification offers to record
              the call. It never records on its own. A browser counts after 20 seconds on the
              microphone, so voice search and dictation don&apos;t.
            </>
          }
        />
        <CheckboxSetting
          label="Stop recording when the call ends"
          checked={settings.stopWhenCallEnds}
          apply={stop}
          onChange={(on) => void stop.apply({ stopWhenCallEnds: on })}
          hint="Stops a Meeting that recorded a call once the call app has used neither the microphone nor the speakers for 30 seconds, or the microphone for 10 minutes. A Meeting with no call in it is never stopped."
        />
        <HelperStatus status={status} saved={settings} />
      </SettingGroup>

      <SettingGroup title="Call apps">
        <div className="field-head">
          <span className="hint">Apps whose use of the microphone means a call.</span>
          <SavedMark status={apps.status} />
        </div>
        <ul className="call-apps" aria-label="Call apps">
          {settings.callApps.map((bundleId) => {
            const name = knownName(settings.knownCallApps, bundleId)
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
            aria-invalid={apps.status.state === 'failed' || undefined}
            onChange={(event) => {
              setAdding(event.target.value)
              if (apps.status.state === 'failed') apps.clear()
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              void add(adding)
            }}
          />
          <button type="button" disabled={adding.trim() === ''} onClick={() => void add(adding)}>
            Add
          </button>
        </div>
        <RefusalText status={apps.status} />
        {recent.length > 0 && (
          <p className="hint">
            Used the microphone recently:{' '}
            {recent.map((app) => (
              <button key={app.bundleId} type="button" onClick={() => void add(app.bundleId)}>
                Add {app.name}
              </button>
            ))}
          </p>
        )}
      </SettingGroup>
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
