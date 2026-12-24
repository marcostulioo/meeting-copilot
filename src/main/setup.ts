import { ipcMain } from 'electron'
import { defaultWhisperServerPath, type MeetingEngine } from '../engine'
import { checkSetup, downloadMissingModels, requiredModels } from '../setup/first-run'
import type { ModelFile, SetupStatus } from '../setup/types'
import models from '../shared/models.json'
import { IpcChannel } from '../shared/ipc'

/** What the app needs now: the Whisper model picked in Settings (or the default), VAD, separation. */
function neededModels(engine: MeetingEngine): ModelFile[] {
  return requiredModels(models, {
    env: process.env,
    pickedWhisperModel: engine.getSettings().transcriptionModel
  })
}

export function setupStatus(engine: MeetingEngine, modelsDir: string): SetupStatus {
  return checkSetup({
    whisperServerPath: defaultWhisperServerPath(),
    modelsDir,
    models: neededModels(engine)
  })
}

/** Wires the first-run window to the setup module. No logic here. */
export function registerSetupIpc(engine: MeetingEngine, modelsDir: string): void {
  ipcMain.handle(IpcChannel.getSetupStatus, () => setupStatus(engine, modelsDir))
  ipcMain.handle(IpcChannel.downloadModels, async (event) => {
    // Closing the window (or quitting) cancels the download; partial files are removed.
    const controller = new AbortController()
    const cancel = (): void => controller.abort()
    event.sender.once('destroyed', cancel)
    try {
      await downloadMissingModels({
        modelsDir,
        models: neededModels(engine),
        signal: controller.signal,
        onProgress: (progress) => {
          if (!event.sender.isDestroyed()) event.sender.send(IpcChannel.setupProgress, progress)
        }
      })
    } finally {
      event.sender.off('destroyed', cancel)
    }
    return setupStatus(engine, modelsDir)
  })
}
