import { ShortcutPicker } from './ShortcutPicker'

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
 * Shows the global shortcut that starts and stops a Meeting and changes it (see
 * ShortcutPicker). Saves on its own, apart from the Settings form.
 */
export function ShortcutSetting(): React.JSX.Element {
  const api = window.meetingCopilot
  return (
    <ShortcutPicker
      load={() => api.getShortcut()}
      change={(accelerator) => api.changeShortcut(accelerator)}
      works="Starts and stops a Meeting from any app."
    />
  )
}
