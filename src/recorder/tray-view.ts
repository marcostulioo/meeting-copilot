import type { RecorderState } from './recorder'
import { needsPermission } from './warnings'

/** What a menu item does; the main process maps each to a call. */
export type TrayAction =
  | 'toggle'
  | 'show-provisional-transcript'
  | 'open-history'
  | 'open-settings'
  | 'quit'

export type TrayMenuEntry =
  | { type: 'action'; label: string; action: TrayAction; enabled: boolean; accelerator?: string }
  /** A line of text the User reads but can't click. */
  | { type: 'info'; label: string }
  | { type: 'separator' }

/** Everything the menu bar icon shows, for the main process to hand to Electron's Tray. */
export interface TrayView {
  icon: 'idle' | 'recording'
  /** Text next to the icon: the elapsed time while recording, empty when idle. */
  title: string
  tooltip: string
  menu: TrayMenuEntry[]
}

export interface TrayContext {
  /** Wall-clock time, to compute the elapsed time. */
  now: number
  /** The global shortcut, as an Electron accelerator, and whether it could be registered. */
  shortcut: { accelerator: string; registered: boolean }
}

const APP_NAME = 'Meeting Copilot'

/** Elapsed time as m:ss, or h:mm:ss from one hour on; partial seconds are dropped. */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`
}

const MODIFIER_SYMBOLS: [RegExp, string][] = [
  [/^(control|ctrl)$/i, '⌃'],
  [/^(alt|option)$/i, '⌥'],
  [/^shift$/i, '⇧'],
  [/^(command|cmd|commandorcontrol|cmdorctrl)$/i, '⌘']
]

/** An Electron accelerator as macOS menus write it, e.g. "Alt+Command+R" → "⌥⌘R". */
export function acceleratorSymbols(accelerator: string): string {
  const parts = accelerator.split('+')
  const key = parts.pop() ?? ''
  const modifiers = MODIFIER_SYMBOLS.flatMap(([pattern, symbol]) =>
    parts.some((part) => pattern.test(part)) ? [symbol] : []
  )
  return modifiers.join('') + key.toUpperCase()
}

/** What the menu bar icon shows for the recorder's state. */
export function trayView(state: RecorderState, { now, shortcut }: TrayContext): TrayView {
  const toggle = (label: string, enabled: boolean): TrayMenuEntry => ({
    type: 'action',
    label,
    action: 'toggle',
    enabled,
    ...(shortcut.registered && { accelerator: shortcut.accelerator })
  })
  const shortcutProblem: TrayMenuEntry[] = shortcut.registered
    ? []
    : [
        {
          type: 'info',
          label: `Shortcut ${acceleratorSymbols(shortcut.accelerator)} is in use by another app`
        }
      ]
  const windows: TrayMenuEntry[] = [
    { type: 'separator' },
    { type: 'action', label: 'Open History', action: 'open-history', enabled: true },
    { type: 'action', label: 'Settings…', action: 'open-settings', enabled: true },
    { type: 'separator' },
    { type: 'action', label: `Quit ${APP_NAME}`, action: 'quit', enabled: true }
  ]

  switch (state.status) {
    case 'idle':
      return {
        icon: 'idle',
        title: '',
        tooltip: APP_NAME,
        menu: [toggle('Start Meeting', true), ...shortcutProblem, ...windows]
      }
    case 'starting':
      return {
        icon: 'idle',
        title: '',
        tooltip: APP_NAME,
        menu: [toggle('Starting…', false), ...shortcutProblem, ...windows]
      }
    case 'stopping':
      return {
        icon: 'recording',
        title: '',
        tooltip: APP_NAME,
        menu: [toggle('Stopping…', false), ...shortcutProblem, ...windows]
      }
    case 'recording': {
      const elapsed = formatElapsed(now - state.startedAt)
      const needsUser = state.warnings.some((warning) => !warning.soft)
      const warnings: TrayMenuEntry[] = state.warnings.map((warning): TrayMenuEntry => {
        const label = warning.soft ? warning.message : `⚠ ${warning.message}`
        // Settings explains how to allow the permission, with a link to its System Settings pane.
        return needsPermission(warning)
          ? { type: 'action', label, action: 'open-settings', enabled: true }
          : { type: 'info', label }
      })
      return {
        icon: 'recording',
        title: needsUser ? `⚠ ${elapsed}` : elapsed,
        tooltip: `${APP_NAME}: recording, ${elapsed}`,
        // The elapsed time is in the title, not the menu: a menu that changes every second
        // would be rebuilt (and closed under the User's pointer) every second.
        menu: [
          { type: 'info', label: 'Recording' },
          ...warnings,
          toggle('Stop Meeting', true),
          // Reopens the floating window after the User closed it.
          {
            type: 'action',
            label: 'Show Provisional Transcript',
            action: 'show-provisional-transcript',
            enabled: true
          },
          ...shortcutProblem,
          ...windows
        ]
      }
    }
  }
}
