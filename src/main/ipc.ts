import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron'
import { join } from 'node:path'
import {
  IMPORTABLE_EXTENSIONS,
  type Channel,
  type ContextCopy,
  type CopyablePart,
  type ExportSettings,
  type FloatingWindowMode,
  type FolderScope,
  type MeetingEngine,
  type Settings
} from '../engine'
import type { CallDetection } from '../recorder/call-detection'
import type { Recorder } from '../recorder/recorder'
import type { GlobalShortcut } from '../recorder/global-shortcut'
import { privacySettingsUrl } from '../recorder/warnings'
import { assistantConfig, locationWarning } from '../mcp/config'
import {
  IpcChannel,
  type AssistantConfig,
  type Confirmation,
  type ContextMenuItem,
  type ImportResult
} from '../shared/ipc'
import { contextMenuTemplate } from '../desktop/context-menu'
import { menuSymbol } from './menu-symbols'
import { openSettingsWindow, setFloatingWindowLayout } from './windows'

/** Wires renderer calls to the engine and engine events to every open window. No domain logic here. */
export function registerIpc(
  engine: MeetingEngine,
  recorder: Recorder,
  shortcut: GlobalShortcut,
  callDetection: CallDetection,
  markShortcut: GlobalShortcut,
  /** A Meeting's title changed: the menu bar lists the recent ones. */
  onMeetingRenamed: () => void = () => {}
): void {
  ipcMain.handle(IpcChannel.listMeetings, (_event, scope?: FolderScope) =>
    engine.listMeetingItems(scope)
  )
  ipcMain.handle(IpcChannel.getMeeting, (_event, id: string) => engine.getMeeting(id))
  ipcMain.handle(IpcChannel.searchMeetings, (_event, query: string, scope?: FolderScope) =>
    engine.hybridSearch(query, scope)
  )
  ipcMain.handle(IpcChannel.askMeetings, (_event, question: string, scope?: FolderScope) =>
    engine.askMeetings(question, scope)
  )
  ipcMain.handle(IpcChannel.listFolders, () => engine.listFolders())
  ipcMain.handle(IpcChannel.createFolder, (_event, name: string) => engine.createFolder(name))
  ipcMain.handle(IpcChannel.renameFolder, (_event, id: string, name: string) =>
    engine.renameFolder(id, name)
  )
  ipcMain.handle(IpcChannel.deleteFolder, (_event, id: string) => engine.deleteFolder(id))
  ipcMain.handle(IpcChannel.moveMeeting, (_event, meetingId: string, folderId: string | null) =>
    engine.moveMeeting(meetingId, folderId)
  )
  ipcMain.handle(IpcChannel.deleteMeeting, (_event, id: string) => engine.deleteMeeting(id))
  ipcMain.handle(IpcChannel.trashMeeting, (_event, id: string) => engine.trashMeeting(id))
  ipcMain.handle(IpcChannel.restoreMeeting, (_event, id: string) => engine.restoreMeeting(id))
  ipcMain.handle(IpcChannel.listTrash, () => engine.listTrash())
  ipcMain.handle(IpcChannel.emptyTrash, () => engine.emptyTrash())
  ipcMain.handle(IpcChannel.finishMeeting, (_event, id: string) => engine.finishMeeting(id))
  ipcMain.handle(IpcChannel.retranscribeMeeting, (_event, id: string) =>
    engine.retranscribeMeeting(id)
  )
  ipcMain.handle(IpcChannel.regenerateSummary, (_event, id: string) => engine.regenerateSummary(id))
  ipcMain.handle(IpcChannel.setSummaryTemplate, (_event, meetingId: string, template) =>
    engine.setSummaryTemplate(meetingId, template)
  )
  ipcMain.handle(IpcChannel.renameMeeting, (_event, id: string, title: string) => {
    engine.renameMeeting(id, title)
    onMeetingRenamed()
  })
  ipcMain.handle(IpcChannel.getSettings, () => engine.getSettings())
  ipcMain.handle(IpcChannel.updateSettings, (_event, changes: Partial<Settings>) => {
    const settings = engine.updateSettings(changes)
    // Starts or stops the call detection helper, and applies the call apps.
    callDetection.settingsChanged()
    return settings
  })
  ipcMain.handle(IpcChannel.getCallDetectionStatus, () => callDetection.status)
  ipcMain.handle(IpcChannel.saveOpenRouterApiKey, (_event, key: string) =>
    engine.saveOpenRouterApiKey(key)
  )
  ipcMain.handle(IpcChannel.removeOpenRouterApiKey, () => engine.removeOpenRouterApiKey())
  ipcMain.handle(IpcChannel.saveGroqApiKey, (_event, key: string) => engine.saveGroqApiKey(key))
  ipcMain.handle(IpcChannel.removeGroqApiKey, () => engine.removeGroqApiKey())
  ipcMain.handle(IpcChannel.getShortcut, () => shortcut.status)
  ipcMain.handle(IpcChannel.changeShortcut, (_event, accelerator: string) =>
    shortcut.change(accelerator)
  )
  ipcMain.handle(IpcChannel.pauseShortcut, (event) => {
    shortcut.pause()
    markShortcut.pause()
    // A window closed (or crashed) while listening must not leave the shortcuts off.
    event.sender.once('destroyed', () => {
      shortcut.resume()
      markShortcut.resume()
    })
  })
  ipcMain.handle(IpcChannel.resumeShortcut, () => {
    shortcut.resume()
    markShortcut.resume()
  })
  ipcMain.handle(IpcChannel.getMarkShortcut, () => markShortcut.status)
  ipcMain.handle(IpcChannel.changeMarkShortcut, (_event, accelerator: string) =>
    markShortcut.change(accelerator)
  )
  ipcMain.handle(IpcChannel.markMoment, (_event, meetingId: string) => engine.markMoment(meetingId))
  ipcMain.handle(IpcChannel.getFloatingWindowMode, () => engine.getFloatingWindowMode())
  ipcMain.handle(IpcChannel.setFloatingWindowMode, (_event, mode: FloatingWindowMode) => {
    engine.setFloatingWindowMode(mode)
    setFloatingWindowLayout(mode)
  })
  ipcMain.handle(IpcChannel.setFloatingWindowExpanded, (_event, expanded: boolean) =>
    setFloatingWindowLayout(expanded ? 'pill-expanded' : 'pill')
  )
  ipcMain.handle(IpcChannel.openSettings, () => {
    openSettingsWindow()
  })
  // The MCP server is built next to this file (see electron.vite.config.ts); the assistant
  // starts it with this executable, so nothing runs in the app for it.
  const assistantSnippet = (): string =>
    assistantConfig({
      executablePath: app.getPath('exe'),
      serverPath: join(__dirname, 'mcp-server.js'),
      dataDir: process.env.MEETING_COPILOT_DATA_DIR || undefined
    })
  ipcMain.handle(IpcChannel.getAssistantConfig, (): AssistantConfig => ({
    snippet: assistantSnippet(),
    warning: locationWarning(app.getPath('exe'))
  }))
  ipcMain.handle(IpcChannel.copyAssistantConfig, () => clipboard.writeText(assistantSnippet()))
  ipcMain.handle(IpcChannel.openPrivacySettings, (_event, channel: Channel) =>
    shell.openExternal(privacySettingsUrl(channel))
  )
  ipcMain.handle(
    IpcChannel.renameSpeaker,
    (_event, meetingId: string, label: string, name: string) =>
      engine.renameSpeaker(meetingId, label, name)
  )
  ipcMain.handle(IpcChannel.setParticipants, (_event, meetingId: string, names: string[]) =>
    engine.setParticipants(meetingId, names)
  )
  ipcMain.handle(
    IpcChannel.acceptNameSuggestion,
    (_event, meetingId: string, label: string, name: string) =>
      engine.acceptNameSuggestion(meetingId, label, name)
  )
  ipcMain.handle(
    IpcChannel.dismissNameSuggestion,
    (_event, meetingId: string, label: string, name: string) =>
      engine.dismissNameSuggestion(meetingId, label, name)
  )
  ipcMain.handle(IpcChannel.setUserNotes, (_event, meetingId: string, notes: string) =>
    engine.setUserNotes(meetingId, notes)
  )
  ipcMain.handle(
    IpcChannel.setActionItemDone,
    (_event, meetingId: string, text: string, done: boolean) =>
      engine.setActionItemDone(meetingId, text, done)
  )
  // Through the recorder, so the menu bar and the capture follow the stop.
  ipcMain.handle(IpcChannel.stopMeeting, (_event, meetingId: string) =>
    recorder.stopMeeting(meetingId)
  )
  ipcMain.handle(IpcChannel.getProvisionalTranscript, (_event, meetingId: string) =>
    engine.getProvisionalTranscript(meetingId)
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
        result.failed.push({
          filePath,
          reason: error instanceof Error ? error.message : String(error)
        })
      }
    }
    return result
  })

  ipcMain.handle(IpcChannel.exportMeeting, async (event, id: string): Promise<string | null> => {
    const options: Electron.SaveDialogOptions = {
      title: 'Export Meeting',
      // A bare file name: macOS opens the dialog in the folder the User last saved to.
      defaultPath: engine.exportMarkdown(id).fileName,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
      properties: ['createDirectory']
    }
    const parent = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePath } = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    if (canceled || !filePath) return null
    await engine.exportMeeting(id, filePath)
    return filePath
  })
  ipcMain.handle(IpcChannel.copyMeetingText, (_event, id: string, part: CopyablePart) =>
    clipboard.writeText(engine.meetingText(id, part))
  )
  ipcMain.handle(IpcChannel.copyMeetingsAsContext, (_event, meetingIds: string[]): ContextCopy => {
    const { markdown, ...fit } = engine.contextExport(meetingIds)
    clipboard.writeText(markdown)
    return fit
  })
  ipcMain.handle(IpcChannel.getExportSettings, () => engine.getExportSettings())
  ipcMain.handle(IpcChannel.setExportSettings, (_event, settings: ExportSettings) =>
    engine.setExportSettings(settings)
  )
  ipcMain.handle(IpcChannel.chooseExportFolder, async (event): Promise<string | null> => {
    const options: Electron.OpenDialogOptions = {
      title: 'Choose the folder to export Meetings to',
      properties: ['openDirectory', 'createDirectory']
    }
    const parent = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePaths } = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    return canceled || filePaths.length === 0 ? null : filePaths[0]
  })

  ipcMain.handle(
    IpcChannel.showContextMenu,
    (event, items: ContextMenuItem[]) =>
      new Promise<string | null>((resolve) => {
        const menu = Menu.buildFromTemplate(
          contextMenuTemplate(items, { choose: resolve, symbol: menuSymbol })
        )
        const window = BrowserWindow.fromWebContents(event.sender) ?? undefined
        // The menu closes before the chosen item's click runs: answer null only after it, so a
        // choice wins (a settled promise ignores the later null).
        menu.popup({ window, callback: () => setTimeout(() => resolve(null), 0) })
      })
  )
  ipcMain.handle(IpcChannel.confirm, async (event, confirmation: Confirmation) => {
    const options: Electron.MessageBoxOptions = {
      type: 'warning',
      message: confirmation.message,
      detail: confirmation.detail,
      buttons: [confirmation.confirm, 'Cancel'],
      defaultId: 0,
      cancelId: 1
    }
    const parent = BrowserWindow.fromWebContents(event.sender)
    const { response } = parent
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options)
    return response === 0
  })

  engine.subscribe((engineEvent) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(IpcChannel.engineEvent, engineEvent)
    }
  })
}
