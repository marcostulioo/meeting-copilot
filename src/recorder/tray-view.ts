import type { Meeting } from '../engine/types'
import type { RecorderState } from './recorder'
import { needsPermission } from './warnings'

/** What a menu item does; the main process maps each to a call. */
export type TrayAction =
  | 'toggle'
  | 'show-provisional-transcript'
  | 'open-history'
  /** Opens the history window at the entry's `meetingId`. */
  | 'open-meeting'
  | 'open-settings'
  /** Opens Settings at Recording, which explains how to allow a missing permission. */
  | 'open-permissions'
  | 'quit'

export interface TrayActionEntry {
  type: 'action'
  label: string
  /** A second line under the label (macOS 14.4 and later), e.g. a Meeting's date. */
  sublabel?: string
  action: TrayAction
  enabled: boolean
  accelerator?: string
  /** The SF Symbol shown before the label, where macOS can draw it. */
  symbol?: string
  /** The Meeting an `open-meeting` item opens. */
  meetingId?: string
}

export type TrayMenuEntry =
  | TrayActionEntry
  /** A line of text the User reads but can't click. */
  | { type: 'info'; label: string; symbol?: string }
  /** A section title, e.g. "Recent Meetings". */
  | { type: 'header'; label: string }
  | { type: 'separator' }

/** A Meeting as the menu lists it among the recent ones. */
export type RecentMeeting = Pick<Meeting, 'id' | 'title' | 'createdAt'>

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
  /** The latest Meetings, newest first (more than shown is fine). */
  recentMeetings?: RecentMeeting[]
}

const APP_NAME = 'Meeting Copilot'
/** How many recent Meetings the menu lists. */
const RECENT_MEETINGS = 3
/** Shown until the Meeting gets a generated title, as in the history window. */
const UNTITLED = 'Untitled Meeting'

/** SF Symbols of the menu items (macOS draws them; elsewhere the items have none). */
const SYMBOLS = {
  start: 'record.circle',
  stop: 'stop.circle',
  recording: 'record.circle.fill',
  busy: 'hourglass',
  provisionalTranscript: 'text.bubble',
  meeting: 'doc.text',
  history: 'clock.arrow.circlepath',
  settings: 'gearshape',
  quit: 'power',
  warning: 'exclamationmark.triangle',
  silent: 'speaker.slash',
  shortcut: 'keyboard'
} as const

/**
 * Elapsed time in whole minutes, for the menu: "under a minute", "12 min", "1 h 5 min". The menu
 * can't change every second like the title next to the icon (see `trayView`).
 */
export function formatElapsedMinutes(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000)
  if (totalMinutes === 0) return 'under a minute'
  const hours = Math.floor(totalMinutes / 60)
  return hours > 0 ? `${hours} h ${totalMinutes % 60} min` : `${totalMinutes} min`
}

/** A Meeting's date and time as the history window shows it, in the system's locale. */
const meetingDate = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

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
export function trayView(
  state: RecorderState,
  { now, shortcut, recentMeetings = [] }: TrayContext
): TrayView {
  const toggle = (label: string, enabled: boolean, symbol: string): TrayMenuEntry => ({
    type: 'action',
    label,
    action: 'toggle',
    enabled,
    ...(shortcut.registered && { accelerator: shortcut.accelerator }),
    symbol
  })
  const shortcutProblem: TrayMenuEntry[] = shortcut.registered
    ? []
    : [
        {
          type: 'info',
          label: `Shortcut ${acceleratorSymbols(shortcut.accelerator)} is in use by another app`,
          symbol: SYMBOLS.shortcut
        }
      ]
  // The Meeting being recorded is already at the top of the menu.
  const recordingId = 'meetingId' in state ? state.meetingId : null
  const recent = recentMeetings
    .filter((meeting) => meeting.id !== recordingId)
    .slice(0, RECENT_MEETINGS)
  const recentEntries: TrayMenuEntry[] =
    recent.length === 0
      ? []
      : [
          { type: 'separator' },
          { type: 'header', label: 'Recent Meetings' },
          ...recent.map((meeting): TrayMenuEntry => ({
            type: 'action',
            label: meeting.title ?? UNTITLED,
            sublabel: meetingDate(meeting.createdAt),
            action: 'open-meeting',
            meetingId: meeting.id,
            enabled: true,
            symbol: SYMBOLS.meeting
          }))
        ]
  const windows: TrayMenuEntry[] = [
    ...recentEntries,
    { type: 'separator' },
    {
      type: 'action',
      label: 'Open History',
      action: 'open-history',
      enabled: true,
      symbol: SYMBOLS.history
    },
    {
      type: 'action',
      label: 'Settings…',
      action: 'open-settings',
      enabled: true,
      symbol: SYMBOLS.settings
    },
    { type: 'separator' },
    {
      type: 'action',
      label: `Quit ${APP_NAME}`,
      action: 'quit',
      enabled: true,
      symbol: SYMBOLS.quit
    }
  ]

  switch (state.status) {
    case 'idle':
      return {
        icon: 'idle',
        title: '',
        tooltip: APP_NAME,
        menu: [toggle('Start Meeting', true, SYMBOLS.start), ...shortcutProblem, ...windows]
      }
    case 'starting':
      return {
        icon: 'idle',
        title: '',
        tooltip: APP_NAME,
        menu: [toggle('Starting…', false, SYMBOLS.busy), ...shortcutProblem, ...windows]
      }
    case 'stopping':
      return {
        icon: 'recording',
        title: '',
        tooltip: APP_NAME,
        menu: [toggle('Stopping…', false, SYMBOLS.busy), ...shortcutProblem, ...windows]
      }
    case 'recording': {
      const elapsed = formatElapsed(now - state.startedAt)
      const needsUser = state.warnings.some((warning) => !warning.soft)
      const warnings: TrayMenuEntry[] = state.warnings.map((warning): TrayMenuEntry => {
        const label = warning.soft ? warning.message : `⚠ ${warning.message}`
        const symbol = warning.soft ? SYMBOLS.silent : SYMBOLS.warning
        return needsPermission(warning)
          ? { type: 'action', label, action: 'open-permissions', enabled: true, symbol }
          : { type: 'info', label, symbol }
      })
      return {
        icon: 'recording',
        title: needsUser ? `⚠ ${elapsed}` : elapsed,
        tooltip: `${APP_NAME}: recording, ${elapsed}`,
        // The title shows the elapsed seconds; the menu only whole minutes, so it is rebuilt
        // once a minute rather than every second (and the tray waits while it is open).
        menu: [
          {
            type: 'info',
            label: `Recording for ${formatElapsedMinutes(now - state.startedAt)}`,
            symbol: SYMBOLS.recording
          },
          ...warnings,
          toggle('Stop Meeting', true, SYMBOLS.stop),
          // Reopens the floating window after the User closed it.
          {
            type: 'action',
            label: 'Show Provisional Transcript',
            action: 'show-provisional-transcript',
            enabled: true,
            symbol: SYMBOLS.provisionalTranscript
          },
          ...shortcutProblem,
          ...windows
        ]
      }
    }
  }
}
