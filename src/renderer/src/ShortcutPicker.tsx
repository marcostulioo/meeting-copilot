import { useEffect, useRef, useState } from 'react'
import type { ShortcutStatus } from '../../shared/ipc'
import { acceleratorOf } from './ShortcutSetting'
import { errorText } from './format'

/**
 * Shows one of the global shortcuts and changes it: after the change button, the next key
 * pressed with its modifiers is sent to the main process, which registers it before saving it.
 * The global shortcuts are paused while listening, so a current one can be pressed too. Saves on
 * its own, apart from any Settings form.
 */
export function ShortcutPicker({
  load,
  change,
  changeLabel = 'Change shortcut',
  works,
  className = 'shortcut-setting'
}: {
  load: () => Promise<ShortcutStatus>
  change: (accelerator: string) => Promise<ShortcutStatus>
  /** The change button's name; each picker in a window needs its own. */
  changeLabel?: string
  /** What the shortcut does, shown while it works, e.g. "Starts and stops a Meeting from any app." */
  works: string
  className?: string
}): React.JSX.Element {
  const api = window.meetingCopilot
  const [status, setStatus] = useState<ShortcutStatus | null>(null)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listener = useRef<HTMLButtonElement>(null)
  const loadRef = useRef(load)

  useEffect(() => {
    let current = true
    void loadRef.current().then((saved) => current && setStatus(saved))
    return () => {
      current = false
    }
  }, [])

  useEffect(() => {
    if (!listening) return
    listener.current?.focus()
    // Registered, a current shortcut would start a Meeting (or mark one) instead of reaching
    // this window.
    void api.pauseShortcut()
    return () => void api.resumeShortcut()
  }, [listening, api])

  async function onKeyDown(event: React.KeyboardEvent): Promise<void> {
    event.preventDefault()
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
    if (event.key === 'Escape' && plain) {
      setListening(false)
      return
    }
    const accelerator = acceleratorOf(event)
    if (accelerator === null) return
    setListening(false)
    try {
      setStatus(await change(accelerator))
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  if (!status) return <p className="hint">Loading the shortcut…</p>

  return (
    <div className={className}>
      <div className="shortcut-row">
        <kbd>{status.label}</kbd>
        {listening ? (
          <button
            type="button"
            ref={listener}
            onKeyDown={onKeyDown}
            onBlur={() => setListening(false)}
          >
            Press the new shortcut… (Esc cancels)
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setError(null)
              setListening(true)
            }}
          >
            {changeLabel}
          </button>
        )}
      </div>
      <p className="hint">
        {status.registered
          ? works
          : 'It is used by another app or by macOS, so pressing it does nothing here: choose another.'}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </div>
  )
}
