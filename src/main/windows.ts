import { app, BrowserWindow, nativeTheme, shell, type WebContents } from 'electron'
import { join } from 'node:path'
import { IpcChannel, type HistoryCommand, type Navigation, type SettingsPane } from '../shared/ipc'
import { windowChrome, type WindowKind } from './window-chrome'

/** The renderer page each window shows: the same bundle, picked by the URL hash. */
type Page = WindowKind

const openWindows = new Map<Page, BrowserWindow>()
/** Where each window was last asked to go, until its page takes it (see `takeNavigation`). */
const pendingNavigation = new Map<Page, Navigation>()

/**
 * Asks a window to go somewhere: kept for its page to take when it opens, and announced to it
 * if it is already open. The page pulls it, so a request sent while it still loads is not lost.
 */
function navigate(page: Page, navigation: Navigation): void {
  pendingNavigation.set(page, navigation)
  openWindows.get(page)?.webContents.send(IpcChannel.navigationRequested)
}

/** Where the window showing `sender` was asked to go, once; null when nothing is waiting. */
export function takeNavigation(sender: WebContents): Navigation | null {
  for (const [page, window] of openWindows) {
    if (window.webContents !== sender) continue
    const navigation = pendingNavigation.get(page) ?? null
    pendingNavigation.delete(page)
    return navigation
  }
  return null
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
    pendingNavigation.delete(page)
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
  if (meetingId) navigate('history', { type: 'meeting', meetingId })
  return openWindow('history', {
    title: 'Meeting Copilot',
    width: 1120,
    height: 720,
    // The sidebar, the Meeting list and the detail at their minimum widths (see Panes.tsx).
    minWidth: 760,
    minHeight: 480
  })
}

/**
 * Opens (or focuses) the history window and has it run an app menu command. A window still
 * loading gets it once its page has loaded (its preload holds it until the page listens).
 */
export function sendHistoryCommand(command: HistoryCommand): void {
  const window = openHistoryWindow()
  const send = (): void => window.webContents.send(IpcChannel.historyCommand, command)
  if (window.webContents.isLoading()) window.webContents.once('did-finish-load', send)
  else send()
}

/**
 * Opens the floating Provisional Transcript window of the Meeting being recorded, or brings it to the
 * front if it is already open. It floats above other apps (and full-screen ones) without taking
 * focus from the call, can be moved by its header, and is destroyed when closed: the Meeting
 * goes on recording. It closes itself when the Meeting stops. Opened when a live Meeting starts;
 * the menu bar's "Show Provisional Transcript" reopens it with this function.
 */
export function showProvisionalTranscriptWindow(): BrowserWindow {
  return openWindow(
    'live',
    {
      title: 'Provisional Transcript',
      width: 380,
      // Room for the User Notes field under the transcript.
      height: 420,
      minWidth: 280,
      minHeight: 260,
      alwaysOnTop: true,
      fullscreenable: false,
      minimizable: false
    },
    (window) => {
      window.setAlwaysOnTop(true, 'floating')
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
      window.showInactive()
    }
  )
}

/** Closes every window, as the User clicking each close button would. */
export function closeAllWindows(): void {
  for (const window of openWindows.values()) window.close()
}

/** Opens the Settings window, at `pane` when given (a missing permission opens Recording). */
export function openSettingsWindow(pane?: SettingsPane): BrowserWindow {
  if (pane) navigate('settings', { type: 'settings-pane', pane })
  return openWindow('settings', {
    title: 'Settings',
    width: 760,
    height: 600,
    minWidth: 640,
    minHeight: 440
  })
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
