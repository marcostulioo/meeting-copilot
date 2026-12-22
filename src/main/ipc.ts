import { BrowserWindow, dialog, ipcMain } from 'electron'
import { IMPORTABLE_EXTENSIONS, type MeetingEngine } from '../engine'
import { IpcChannel, type ImportResult } from '../shared/ipc'

/** Wires renderer calls to the engine and engine events to every open window. No domain logic here. */
export function registerIpc(engine: MeetingEngine): void {
  ipcMain.handle(IpcChannel.listMeetings, () => engine.listMeetings())
  ipcMain.handle(IpcChannel.getMeeting, (_event, id: string) => engine.getMeeting(id))
  ipcMain.handle(IpcChannel.searchMeetings, (_event, query: string) => engine.searchMeetings(query))
  ipcMain.handle(IpcChannel.deleteMeeting, (_event, id: string) => engine.deleteMeeting(id))
  ipcMain.handle(IpcChannel.regenerateSummary, (_event, id: string) => engine.regenerateSummary(id))
  ipcMain.handle(IpcChannel.renameMeeting, (_event, id: string, title: string) =>
    engine.renameMeeting(id, title)
  )
  ipcMain.handle(IpcChannel.importAudioFiles, async (event): Promise<ImportResult> => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: 'Import audio',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: IMPORTABLE_EXTENSIONS.map((ext) => ext.slice(1)) }]
    }
    const { canceled, filePaths } = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    const result: ImportResult = { imported: [], failed: [] }
    if (canceled) return result
    for (const filePath of filePaths) {
      try {
        result.imported.push(await engine.importFile(filePath))
      } catch (error) {
        result.failed.push({ filePath, reason: error instanceof Error ? error.message : String(error) })
      }
    }
    return result
  })

  engine.subscribe((engineEvent) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(IpcChannel.engineEvent, engineEvent)
    }
  })
}
