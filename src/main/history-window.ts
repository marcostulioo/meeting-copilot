import { BrowserWindow, shell } from 'electron'
import { join } from 'node:path'

let historyWindow: BrowserWindow | null = null

/**
 * Opens the history window, or focuses it if it is already open. The window is
 * destroyed when closed (not hidden), so it holds no memory while the app is idle.
 */
export function openHistoryWindow(): BrowserWindow {
  if (historyWindow) {
    historyWindow.focus()
    return historyWindow
  }

  const window = new BrowserWindow({
    title: 'Meeting Copilot',
    width: 1000,
    height: 700,
    minWidth: 720,
    minHeight: 480,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  historyWindow = window

  window.once('ready-to-show', () => window.show())
  window.on('closed', () => {
    historyWindow = null
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return window
}
