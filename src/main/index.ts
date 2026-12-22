import { app, BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createMeetingEngine, type MeetingEngine } from '../engine'
import models from '../shared/models.json'
import { openHistoryWindow } from './history-window'
import { registerIpc } from './ipc'

// Running from source, read optional overrides from .env (see .env.example).
if (!app.isPackaged && existsSync('.env')) process.loadEnvFile('.env')

let engine: MeetingEngine | undefined

function startEngine(): MeetingEngine {
  // userData is "~/Library/Application Support/Meeting Copilot", from productName.
  const dataDir = app.getPath('userData')
  const modelsDir = join(dataDir, 'models')
  return createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: process.env.MEETING_COPILOT_WHISPER_MODEL || join(modelsDir, models.whisper.file),
      vadModelPath: join(modelsDir, models.vad.file)
    },
    // Used while no key is saved in Settings (development).
    summary: { environmentApiKey: process.env.OPENROUTER_API_KEY || undefined }
  })
}

void app.whenReady().then(() => {
  engine = startEngine()
  registerIpc(engine)
  openHistoryWindow()

  // macOS: clicking the dock icon with no window open reopens the history window.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openHistoryWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// Stop whisper-server and close the database before quitting.
let engineClosed = false
app.on('will-quit', (event) => {
  if (!engine || engineClosed) return
  event.preventDefault()
  void engine.close().finally(() => {
    engineClosed = true
    app.quit()
  })
})
