import { app, BrowserWindow, nativeTheme, screen, shell, systemPreferences } from 'electron'
import { join } from 'node:path'
import type { FloatingWindowMode } from '../engine'
import { IpcChannel, type HistoryCommand, type Navigation, type SettingsPane } from '../shared/ipc'
import {
  expandedPillFrame,
  FLOATING_SIZE,
  floatingWindowRules,
  fullFrame,
  pillFrame,
  windowChrome,
  type FloatingLayout,
  type Frame,
  type WindowKind
} from './window-chrome'

/** The renderer page each window shows: the same bundle, picked by the URL hash. */
type Page = WindowKind

const openWindows = new Map<Page, BrowserWindow>()
/**
 * Sends a page a message from the main process (an app menu command, where to go): now if it
 * has loaded, else once it has. The preload holds messages that arrive before the page listens.
 */
function sendToPage(window: BrowserWindow, channel: string, message: unknown): void {
  const send = (): void => window.webContents.send(channel, message)
  if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send)
  else send()
}

/** Asks a window's page to go somewhere (a Settings pane, a Meeting). */
function navigate(window: BrowserWindow, navigation: Navigation): BrowserWindow {
  sendToPage(window, IpcChannel.navigate, navigation)
  return window
}

/**
 * The dock icon shows only while the history or Settings window is open. Idle, the app lives in
 * the menu bar alone; with one of those open the dock icon (and so Cmd-Tab and Mission Control)
 * is how the User gets back to it, as any window they opened expects. The floating live
 * transcript window doesn't count: it opens by itself during a call and stays on top anyway.
 */
function updateDockIcon(): void {
  if (isAppWindowOpen()) void app.dock?.show()
  else app.dock?.hide()
}

/** Whether the history or Settings window is open (the Provisional Transcript window aside). */
export function isAppWindowOpen(): boolean {
  return [...openWindows.keys()].some((page) => page !== 'live')
}

/**
 * Opens the window for `page`, or focuses it if it is already open. Windows are destroyed when
 * closed (not hidden), so they hold no memory while the app is idle.
 */
function openWindow(
  page: Page,
  options: Electron.BrowserWindowConstructorOptions,
  show: (window: BrowserWindow) => void = (window) => window.show()
): BrowserWindow {
  const open = openWindows.get(page)
  if (open) {
    show(open)
    return open
  }

  const window = new BrowserWindow({
    ...options,
    ...windowChrome(page, {
      dark: nativeTheme.shouldUseDarkColors,
      reduceTransparency: nativeTheme.prefersReducedTransparency,
      increaseContrast: nativeTheme.shouldUseHighContrastColors
    }),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  openWindows.set(page, window)
  updateDockIcon()

  window.once('ready-to-show', () => show(window))
  window.on('closed', () => {
    openWindows.delete(page)
    updateDockIcon()
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${page}`)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'), { hash: page })
  }
  return window
}

/** Opens the history window, at `meetingId` when given (the menu bar's recent Meetings). */
export function openHistoryWindow(meetingId?: string): BrowserWindow {
  const window = openWindow('history', {
    title: 'Meeting Copilot',
    width: 1120,
    height: 720,
    // The sidebar, the Meeting list and the detail at their minimum widths (see Panes.tsx).
    minWidth: 760,
    minHeight: 480
  })
  return meetingId ? navigate(window, { type: 'meeting', meetingId }) : window
}

/**
 * Opens (or focuses) the history window and sends it somewhere: a meetingcopilot:// link's
 * Meeting at its moment, or why the link opened none.
 */
export function showInHistory(navigation: Navigation): BrowserWindow {
  return navigate(openHistoryWindow(), navigation)
}

/**
 * Opens (or focuses) the history window and has it run an app menu command. A window still
 * loading gets it once its page has loaded (its preload holds it until the page listens).
 */
export function sendHistoryCommand(command: HistoryCommand): void {
  sendToPage(openHistoryWindow(), IpcChannel.historyCommand, command)
}

/**
 * Has the history window run an app menu command about what it shows (its search field, the
 * Meeting open in it), only when it is the window in front: in Settings, Cmd+F or Cmd+1 do
 * nothing rather than bring the history window up.
 */
export function sendFrontHistoryCommand(command: HistoryCommand): void {
  const history = openWindows.get('history')
  if (history?.isFocused()) sendToPage(history, IpcChannel.historyCommand, command)
}

/** The floating window's layout now, and what turning back from the pill needs. */
let floatingLayout: FloatingLayout = 'full'
/** Where the pill is (its collapsed frame), set while in the pill. */
let pillAt: Frame | undefined
/** The frame the expanded pill was given, to tell whether the User moved it meanwhile. */
let expandedAt: Frame | undefined
/** The full window's size when it last turned into the pill. */
let fullSize: { width: number; height: number } | undefined

/** The screen work area (no menu bar, no Dock) where the pointer is: where a window opens. */
const workAreaUnderPointer = (): Frame =>
  screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea

/** Native resizing animates, unless the User asked macOS to reduce motion. */
const animates = (): boolean => !systemPreferences.getAnimationSettings().prefersReducedMotion

function applyRules(window: BrowserWindow, layout: FloatingLayout): void {
  const rules = floatingWindowRules(layout)
  window.setResizable(rules.resizable)
  window.setWindowButtonVisibility(rules.windowButtonsVisible)
  window.setMinimumSize(rules.minimumSize.width, rules.minimumSize.height)
}

/**
 * Opens the floating Provisional Transcript window of the Meeting being recorded, or brings it to the
 * front if it is already open. It floats above other apps (and full-screen ones) without taking
 * focus from the call, can be moved by its header, and is destroyed when closed: the Meeting
 * goes on recording. It closes itself when the Meeting stops. Opened when a live Meeting starts,
 * in the mode the User left it in (full, or the pill docked at the screen edge); the menu
 * bar's "Show Provisional Transcript" reopens it with this function.
 */
export function showProvisionalTranscriptWindow(mode: FloatingWindowMode = 'full'): BrowserWindow {
  const opening = !openWindows.has('live')
  let frame: Partial<Frame> = FLOATING_SIZE.full
  if (opening) {
    floatingLayout = mode
    expandedAt = undefined
    fullSize = undefined
    if (mode === 'pill') {
      const workArea = workAreaUnderPointer()
      pillAt = pillFrame({ ...workArea, height: 0 }, workArea)
      frame = pillAt
    }
  }
  const rules = floatingWindowRules(floatingLayout)
  return openWindow(
    'live',
    {
      title: 'Provisional Transcript',
      // Full: room for the User Notes field under the transcript.
      ...frame,
      minWidth: rules.minimumSize.width,
      minHeight: rules.minimumSize.height,
      resizable: rules.resizable,
      alwaysOnTop: true,
      fullscreenable: false,
      minimizable: false
    },
    (window) => {
      window.setWindowButtonVisibility(floatingWindowRules(floatingLayout).windowButtonsVisible)
      window.setAlwaysOnTop(true, 'floating')
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      window.showInactive()
    }
  )
}

/**
 * Turns the open floating window into `layout`: the pill docks at the right edge of its screen;
 * the expanded pill grows to show the User Notes field; the full window comes back with its
 * top right corner where the pill was. Never focuses it. Does nothing without the window, and
 * expanding does nothing outside the pill.
 */
export function setFloatingWindowLayout(layout: FloatingLayout): void {
  const window = openWindows.get('live')
  if (!window || layout === floatingLayout) return
  if (floatingLayout === 'full' && layout === 'pill-expanded') return
  const current = window.getBounds()
  const workArea = screen.getDisplayMatching(current).workArea
  // Where the collapsed pill is: where the User left it, even if they moved it while expanded.
  const pill =
    floatingLayout === 'pill-expanded' &&
    expandedAt &&
    (current.x !== expandedAt.x || current.y !== expandedAt.y)
      ? { ...current, height: FLOATING_SIZE.pill.height }
      : floatingLayout === 'pill-expanded'
        ? pillAt!
        : { ...current }
  let next: Frame
  if (layout === 'full') {
    next = fullFrame(pill, workArea, fullSize)
  } else if (floatingLayout === 'full') {
    fullSize = { width: current.width, height: current.height }
    next = pillAt = pillFrame(current, workArea)
  } else if (layout === 'pill-expanded') {
    pillAt = pill
    next = expandedAt = expandedPillFrame(pill, workArea)
  } else {
    next = pillAt = pill
  }
  floatingLayout = layout
  // The smaller minimum first, so neither the shrink nor the growth is held back by it.
  window.setMinimumSize(FLOATING_SIZE.pill.width, FLOATING_SIZE.pill.height)
  window.setBounds(next, animates())
  applyRules(window, layout)
}

/** Closes every window, as the User clicking each close button would. */
export function closeAllWindows(): void {
  for (const window of openWindows.values()) window.close()
}

/** Opens the Settings window, at `pane` when given (a missing permission opens Recording). */
export function openSettingsWindow(pane?: SettingsPane): BrowserWindow {
  const window = openWindow('settings', {
    title: 'Settings',
    width: 760,
    height: 600,
    minWidth: 640,
    minHeight: 440
  })
  return pane ? navigate(window, { type: 'settings-pane', pane }) : window
}

/** The first-run window: installs whisper.cpp's instructions and downloads the models. */
export function openSetupWindow(): BrowserWindow {
  return openWindow('setup', {
    title: 'Set up Meeting Copilot',
    width: 760,
    height: 600,
    minWidth: 640,
    minHeight: 440
  })
}
