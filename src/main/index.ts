import { app, Menu } from 'electron'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  createMeetingEngine,
  DEEP_LINK_PROTOCOL,
  deepLinkInArgv,
  deepLinkTarget,
  type MeetingEngine
} from '../engine'
import { opensHistoryAtLaunch } from '../recorder/launch'
import type { CallDetection } from '../recorder/call-detection'
import type { Recorder } from '../recorder/recorder'
import models from '../shared/models.json'
import { startDiarizationUtilityProcess } from './diarization-process'
import { startEmbeddingUtilityProcess } from './embedding-process'
import { appMenuTemplate } from '../desktop/app-menu'
import { registerIpc } from './ipc'
import { startMenuBar } from './menu-bar'
import { safeStorageEncryptor } from './secret-encryptor'
import { registerSetupIpc, setupStatus } from './setup'
import {
  isAppWindowOpen,
  openHistoryWindow,
  openSettingsWindow,
  openSetupWindow,
  sendFrontHistoryCommand,
  sendHistoryCommand,
  showInHistory,
  showProvisionalTranscriptWindow
} from './windows'

// Running from source, read optional overrides from .env (see .env.example).
if (!app.isPackaged && existsSync('.env')) process.loadEnvFile('.env')

// userData is "~/Library/Application Support/Meeting Copilot", from productName.
const modelsDir = join(app.getPath('userData'), 'models')
// Development: another data folder (database, audio, single-instance lock) with the same
// models, e.g. so the scripted capture check runs beside your own copy of the app.
if (process.env.MEETING_COPILOT_DATA_DIR) {
  app.setPath('userData', process.env.MEETING_COPILOT_DATA_DIR)
}

let engine: MeetingEngine | undefined
let recorder: Recorder | undefined
let callDetection: CallDetection | undefined

function startEngine(): MeetingEngine {
  const dataDir = app.getPath('userData')
  return createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: process.env.MEETING_COPILOT_WHISPER_MODEL || join(modelsDir, models.whisper.file),
      // The models the User can pick in Settings.
      modelsDir,
      vadModelPath: join(modelsDir, models.vad.file)
    },
    // Used while no key is saved in Settings (development).
    summary: {
      environmentApiKey: process.env.OPENROUTER_API_KEY || undefined,
      environmentGroqApiKey: process.env.GROQ_API_KEY || undefined
    },
    secretEncryptor: safeStorageEncryptor,
    diarization: {
      segmentationModelPath: join(modelsDir, models.speakerSegmentation.file),
      embeddingModelPath: join(modelsDir, models.speakerEmbedding.file),
      // Built next to this file by electron-vite (see electron.vite.config.ts).
      workerPath: join(__dirname, 'diarization-worker.js'),
      startProcess: startDiarizationUtilityProcess
    },
    embedding: {
      modelPath: join(modelsDir, models.embedding.model.file),
      tokenizerPath: join(modelsDir, models.embedding.tokenizer.file),
      modelName: models.embedding.name,
      queryPrefix: models.embedding.queryPrefix,
      passagePrefix: models.embedding.passagePrefix,
      maxTokens: models.embedding.maxTokens,
      minSimilarity: models.embedding.minSimilarity,
      questionMinSimilarity: models.embedding.questionMinSimilarity,
      contextSegments: models.embedding.contextSegments,
      workerPath: join(__dirname, 'embedding-worker.js'),
      startProcess: startEmbeddingUtilityProcess
    }
  })
}

/**
 * Opening the app (launch, Finder, Spotlight) shows the first-run window while whisper-server or
 * a model is missing, and the history window otherwise.
 */
function openMainWindow(): void {
  if (engine && !setupStatus(engine, modelsDir).ready) openSetupWindow()
  else openHistoryWindow()
}

/**
 * A meetingcopilot:// link that arrived before the engine started (the link launched the app),
 * opened once it has. In development it can come as an argument (`npm run open:link -- …`).
 */
let pendingLink: string | undefined = deepLinkInArgv(process.argv)

/**
 * Opens a meetingcopilot:// link: the history window at its Meeting and moment, or saying why
 * not (deep-link.ts decides; a link can do nothing else). Waits for the engine when it comes
 * first.
 */
function openLink(link: string): void {
  if (!engine) {
    pendingLink = link
    return
  }
  const meetings = engine
  showInHistory(deepLinkTarget(link, (id) => meetings.meetingPresence(id)))
  // A link followed in another app (or a second copy) brings the app forward.
  app.focus({ steal: true })
}

/**
 * Makes this app the handler of meetingcopilot:// links. Packaged, electron-builder.yml declares
 * the scheme in Info.plist, which macOS requires. From source, Electron's own Info.plist does
 * not declare it, so on macOS this fails and a link reaches the app only as an argument (see
 * `npm run open:link`); the arguments form is what Windows and Linux would need.
 */
function registerLinkProtocol(): void {
  const registered = process.defaultApp
    ? process.argv.length >= 2 &&
      app.setAsDefaultProtocolClient(DEEP_LINK_PROTOCOL, process.execPath, [
        resolve(process.argv[1])
      ])
    : app.setAsDefaultProtocolClient(DEEP_LINK_PROTOCOL)
  if (!registered && process.defaultApp) {
    console.info(
      `${DEEP_LINK_PROTOCOL}:// links reach the app run from source only as an argument: npm run open:link -- "<link>"`
    )
  }
}

// One copy of the app per data folder: on start the engine takes Meetings left in a working
// stage for interrupted ones, which would be wrong while another copy is still working on them.
// A second copy started with a link (development) hands it over here and quits.
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_event, argv) => {
    const link = deepLinkInArgv(argv)
    if (link) openLink(link)
    else openMainWindow()
  })
  // macOS hands links over with this event, also the one that launched the app, so it is
  // listened to before 'ready' (Electron's deep link guide).
  app.on('open-url', (event, url) => {
    event.preventDefault()
    openLink(url)
  })
  registerLinkProtocol()
}

// Idle, the app lives in the menu bar only (see windows.ts for when the dock icon shows).
app.dock?.hide()

void app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return
  engine = startEngine()
  const menuBar = startMenuBar(engine)
  recorder = menuBar.recorder
  callDetection = menuBar.callDetection
  registerIpc(
    engine,
    recorder,
    menuBar.shortcut,
    callDetection,
    menuBar.markShortcut,
    menuBar.refreshRecentMeetings
  )
  registerSetupIpc(engine, modelsDir)
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      appMenuTemplate(
        app.name,
        {
          openSettings: () => void openSettingsWindow(),
          historyCommand: sendHistoryCommand,
          frontHistoryCommand: sendFrontHistoryCommand
        },
        { dev: !app.isPackaged }
      )
    )
  )
  if (!setupStatus(engine, modelsDir).ready) openSetupWindow()
  else if (!pendingLink && opensHistoryAtLaunch(engine.listMeetings())) openHistoryWindow()
  // The link that launched the app (open-url came before the engine started).
  if (pendingLink) openLink(pendingLink)
  pendingLink = undefined
  // Whatever starts a live Meeting (menu bar, shortcut), its Provisional Transcript window opens.
  const started = engine
  started.subscribe((event) => {
    if (event.type === 'meeting-stage-changed' && event.stage === 'recording') {
      showProvisionalTranscriptWindow(started.getFloatingWindowMode())
    }
  })

  // macOS: opening the app again (Finder, Spotlight) with no window open shows the history
  // (or first-run) window, even while the floating Provisional Transcript window is up.
  app.on('activate', () => {
    if (!isAppWindowOpen()) openMainWindow()
  })
})

// Closing the last window leaves the app running in the menu bar.
app.on('window-all-closed', () => {})

// Stop whisper-server and close the database before quitting.
let engineClosed = false
app.on('will-quit', (event) => {
  if (!engine || engineClosed) return
  event.preventDefault()
  // A Meeting still recording keeps its audio; the next launch offers to finish it.
  recorder?.dispose()
  // Closes the call detection helper's stdin, so it exits (it would anyway once the app is gone).
  void Promise.allSettled([callDetection?.dispose(), engine.close()]).finally(() => {
    engineClosed = true
    app.quit()
  })
})
