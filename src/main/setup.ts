import { ipcMain } from 'electron'
import { defaultWhisperServerPath } from '../engine'
import { checkSetup, downloadMissingModels, requiredModels } from '../setup/first-run'
import type { SetupStatus } from '../setup/types'
import models from '../shared/models.json'
import { IpcChannel } from '../shared/ipc'

export function setupStatus(modelsDir: string): SetupStatus {
  return checkSetup({
    whisperServerPath: defaultWhisperServerPath(),
    modelsDir,
    models: requiredModels(models, process.env)
  })
}

/** Wires the first-run window to the setup module. No logic here. */
export function registerSetupIpc(modelsDir: string): void {
  ipcMain.handle(IpcChannel.getSetupStatus, () => setupStatus(modelsDir))
  ipcMain.handle(IpcChannel.downloadModels, async (event) => {
    // Closing the window (or quitting) cancels the download; partial files are removed.
    const controller = new AbortController()
    const cancel = (): void => controller.abort()
    event.sender.once('destroyed', cancel)
    try {
      await downloadMissingModels({
        modelsDir,
        models: requiredModels(models, process.env),
        signal: controller.signal,
        onProgress: (progress) => {
          if (!event.sender.isDestroyed()) event.sender.send(IpcChannel.setupProgress, progress)
        }
      })
    } finally {
      event.sender.off('destroyed', cancel)
    }
    return setupStatus(modelsDir)
  })
}
