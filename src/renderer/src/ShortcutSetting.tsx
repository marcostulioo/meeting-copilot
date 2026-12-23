import { useEffect, useRef, useState } from 'react'
import type { ShortcutStatus } from '../../shared/ipc'
import { errorText } from './format'

/** `KeyboardEvent.code` of keys whose accelerator name is not the code itself. */
const KEYS_BY_CODE: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Backquote: '`'
}
const MODIFIER_CODES = /^(Meta|Control|Alt|Shift|OS)(Left|Right)?$/

/**
 * The Electron accelerator for a key press, from the physical key (`code`) rather than the
 * character: with Option held, macOS turns "R" into "®". Null for a modifier alone, which waits
 * for the key. Whether it is a valid shortcut is up to the engine, which says why when not.
 */
export function acceleratorOf(event: React.KeyboardEvent): string | null {
  const { code } = event
  if (MODIFIER_CODES.test(code)) return null
  const key =
    /^Key([A-Z])$/.exec(code)?.[1] ?? /^Digit(\d)$/.exec(code)?.[1] ?? KEYS_BY_CODE[code] ?? code
  const modifiers = [
    event.ctrlKey && 'Control',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && 'Command'
  ].filter(Boolean)
  return [...modifiers, key].join('+')
}

/**
 * Shows the global shortcut and changes it: after "Change shortcut", the next key pressed with
 * its modifiers is sent to the main process, which registers it before saving it. The shortcut
 * is paused while listening, so the current one can be pressed too. Saves on its own, apart
 * from the Settings form.
 */
export function ShortcutSetting(): React.JSX.Element {
  const api = window.meetingCopilot
  const [status, setStatus] = useState<ShortcutStatus | null>(null)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listener = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let current = true
    void api.getShortcut().then((saved) => current && setStatus(saved))
    return () => {
      current = false
    }
  }, [api])

  useEffect(() => {
    if (!listening) return
    listener.current?.focus()
    // Registered, the current shortcut would start a Meeting instead of reaching this window.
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
      setStatus(await api.changeShortcut(accelerator))
    } catch (failure) {
      setError(errorText(failure))
    }
  }

  if (!status) return <p className="hint">Loading the shortcut…</p>

  return (
    <div className="shortcut-setting">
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
            Change shortcut
          </button>
        )}
      </div>
      <p className="hint">
        {status.registered
          ? 'Starts and stops a Meeting from any app.'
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
