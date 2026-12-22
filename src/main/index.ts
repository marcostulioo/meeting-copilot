import { app, BrowserWindow } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createMeetingEngine, type MeetingEngine } from '../engine'
import models from '../shared/models.json'
import { startDiarizationUtilityProcess } from './diarization-process'
import { registerIpc } from './ipc'
import { safeStorageEncryptor } from './secret-encryptor'
import { openHistoryWindow } from './windows'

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
    summary: { environmentApiKey: process.env.OPENROUTER_API_KEY || undefined },
    secretEncryptor: safeStorageEncryptor,
    diarization: {
      segmentationModelPath: join(modelsDir, models.speakerSegmentation.file),
      embeddingModelPath: join(modelsDir, models.speakerEmbedding.file),
      // Built next to this file by electron-vite (see electron.vite.config.ts).
      workerPath: join(__dirname, 'diarization-worker.js'),
      startProcess: startDiarizationUtilityProcess
    }
  })
}

// One copy of the app per data folder: on start the engine takes Meetings left in a working
// stage for interrupted ones, which would be wrong while another copy is still working on them.
if (!app.requestSingleInstanceLock()) app.quit()
else app.on('second-instance', () => openHistoryWindow())

void app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return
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
