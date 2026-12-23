import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'

/** The renderer page each window shows: the same bundle, picked by the URL hash. */
type Page = 'history' | 'settings'

const openWindows = new Map<Page, BrowserWindow>()

/**
 * The dock icon shows only while a window is open. Idle, the app lives in the menu bar alone;
 * with a window open the dock icon (and so Cmd-Tab and Mission Control) is how the User gets
 * back to it, as any window they opened expects.
 */
function updateDockIcon(): void {
  if (openWindows.size > 0) void app.dock?.show()
  else app.dock?.hide()
}

/**
 * Opens the window for `page`, or focuses it if it is already open. Windows are destroyed when
 * closed (not hidden), so they hold no memory while the app is idle.
 */
function openWindow(page: Page, options: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const open = openWindows.get(page)
  if (open) {
    open.focus()
    return open
  }

  const window = new BrowserWindow({
    ...options,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  openWindows.set(page, window)
  updateDockIcon()

  window.once('ready-to-show', () => window.show())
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

export function openHistoryWindow(): BrowserWindow {
  return openWindow('history', {
    title: 'Meeting Copilot',
    width: 1000,
    height: 700,
    minWidth: 720,
    minHeight: 480
  })
}

export function openSettingsWindow(): BrowserWindow {
  return openWindow('settings', {
    title: 'Settings',
    width: 560,
    height: 640,
    minWidth: 480,
    minHeight: 480
  })
}
