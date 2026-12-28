/** The global shortcut until the User changes it: ⌥⌘R. */
export const DEFAULT_GLOBAL_SHORTCUT = 'Alt+Command+R'

/** The Mark moment shortcut until the User changes it: ⌥⌘K. */
export const DEFAULT_MARK_SHORTCUT = 'Alt+Command+K'

/** Modifiers as Electron accepts them, by lowercase name, and how they are stored. */
const MODIFIERS: Record<string, string> = {
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  command: 'Command',
  cmd: 'Command',
  // On macOS these mean Command.
  commandorcontrol: 'Command',
  cmdorctrl: 'Command'
}
/** The order macOS menus write modifiers in: ⌃⌥⇧⌘. */
const MODIFIER_ORDER = ['Control', 'Alt', 'Shift', 'Command']

/** Keys a shortcut can use besides letters, digits and F1–F24, by lowercase name. */
const NAMED_KEYS: Record<string, string> = Object.fromEntries(
  [
    'Space',
    'Tab',
    'Enter',
    'Backspace',
    'Delete',
    'Escape',
    'Up',
    'Down',
    'Left',
    'Right',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    'Plus',
    ..."-=[];',./\\`"
  ].map((key) => [key.toLowerCase(), key])
)

const canonicalKey = (key: string): string | undefined => {
  if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase()
  const fKey = /^f([1-9]|1[0-9]|2[0-4])$/i.exec(key)
  if (fKey) return `F${fKey[1]}`
  return NAMED_KEYS[key.toLowerCase()]
}

/**
 * Checks a global shortcut, written as an Electron accelerator ("Alt+Command+R"), and returns
 * it the way it is stored: modifiers in macOS order with their Electron names, then the key.
 * It needs Command, Control or Option, so typing (with or without Shift) never sets it off.
 * Throws a reason the User can read.
 */
export function normalizeShortcut(accelerator: string): string {
  const written = accelerator.trim()
  const parts = written.split('+').map((part) => part.trim())
  const key = parts.pop() ?? ''
  const modifiers = new Set<string>()
  for (const part of parts) {
    const modifier = MODIFIERS[part.toLowerCase()]
    if (!modifier) throw new Error(`"${written}" is not a shortcut: "${part}" is not a modifier`)
    if (modifiers.has(modifier)) throw new Error(`"${written}" names a modifier twice`)
    modifiers.add(modifier)
  }
  if (written !== '' && MODIFIERS[key.toLowerCase()]) {
    throw new Error(`"${written}" has no key besides its modifiers`)
  }
  if (written === '' || !['Command', 'Control', 'Alt'].some((m) => modifiers.has(m))) {
    throw new Error(
      'Choose a key with Command, Control or Option (and Shift if you like), so typing never sets it off'
    )
  }
  const stored = canonicalKey(key)
  if (!stored) throw new Error(`"${written}" is not a shortcut: "${key}" is not a key it can use`)
  return [...MODIFIER_ORDER.filter((m) => modifiers.has(m)), stored].join('+')
}

const SYMBOLS: Record<string, string> = { Control: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' }

/** A stored shortcut as macOS menus show it: "Alt+Command+R" → "⌥⌘R". */
export const shortcutSymbols = (stored: string): string =>
  stored
    .split('+')
    .map((part, index, parts) => (index < parts.length - 1 ? SYMBOLS[part] : part))
    .join('')
