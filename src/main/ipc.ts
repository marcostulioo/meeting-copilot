import { BrowserWindow, dialog, ipcMain } from 'electron'
import { IMPORTABLE_EXTENSIONS, type Meeting, type MeetingEngine } from '../engine'
import { IpcChannel } from '../shared/ipc'

/** Wires renderer calls to the engine and engine events to every open window. No domain logic here. */
export function registerIpc(engine: MeetingEngine): void {
  ipcMain.handle(IpcChannel.listMeetings, () => engine.listMeetings())
  ipcMain.handle(IpcChannel.getMeeting, (_event, id: string) => engine.getMeeting(id))
  ipcMain.handle(IpcChannel.importAudioFiles, async (event): Promise<Meeting[]> => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: 'Import audio',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: IMPORTABLE_EXTENSIONS.map((ext) => ext.slice(1)) }]
    }
    const { canceled, filePaths } = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (canceled) return []
    return Promise.all(filePaths.map((path) => engine.importFile(path)))
  })

  engine.subscribe((engineEvent) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(IpcChannel.engineEvent, engineEvent)
    }
  })
}
