import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { EngineEvent } from '../engine/types'
import type { DownloadProgress } from '../setup/types'
import { IpcChannel, type HistoryCommand, type MeetingCopilotApi } from '../shared/ipc'

// The app menu can send a command while the history window is still loading (File › Import
// Audio… with no window open): commands that arrive before the page subscribes wait here.
const historyListeners = new Set<(command: HistoryCommand) => void>()
const pendingHistoryCommands: HistoryCommand[] = []
ipcRenderer.on(IpcChannel.historyCommand, (_event: IpcRendererEvent, command: HistoryCommand) => {
  if (historyListeners.size === 0) pendingHistoryCommands.push(command)
  for (const listener of historyListeners) listener(command)
})

const api: MeetingCopilotApi = {
  listMeetings: (scope) => ipcRenderer.invoke(IpcChannel.listMeetings, scope),
  getMeeting: (id) => ipcRenderer.invoke(IpcChannel.getMeeting, id),
  searchMeetings: (query, scope) => ipcRenderer.invoke(IpcChannel.searchMeetings, query, scope),
  askMeetings: (question, scope) => ipcRenderer.invoke(IpcChannel.askMeetings, question, scope),
  listFolders: () => ipcRenderer.invoke(IpcChannel.listFolders),
  createFolder: (name) => ipcRenderer.invoke(IpcChannel.createFolder, name),
  renameFolder: (id, name) => ipcRenderer.invoke(IpcChannel.renameFolder, id, name),
  deleteFolder: (id) => ipcRenderer.invoke(IpcChannel.deleteFolder, id),
  moveMeeting: (meetingId, folderId) =>
    ipcRenderer.invoke(IpcChannel.moveMeeting, meetingId, folderId),
  deleteMeeting: (id) => ipcRenderer.invoke(IpcChannel.deleteMeeting, id),
  finishMeeting: (id) => ipcRenderer.invoke(IpcChannel.finishMeeting, id),
  retranscribeMeeting: (id) => ipcRenderer.invoke(IpcChannel.retranscribeMeeting, id),
  importAudioFiles: () => ipcRenderer.invoke(IpcChannel.importAudioFiles),
  regenerateSummary: (id) => ipcRenderer.invoke(IpcChannel.regenerateSummary, id),
  renameMeeting: (id, title) => ipcRenderer.invoke(IpcChannel.renameMeeting, id, title),
  exportMeeting: (id) => ipcRenderer.invoke(IpcChannel.exportMeeting, id),
  copyMeetingText: (id, part) => ipcRenderer.invoke(IpcChannel.copyMeetingText, id, part),
  copyMeetingsAsContext: (meetingIds) =>
    ipcRenderer.invoke(IpcChannel.copyMeetingsAsContext, meetingIds),
  getExportSettings: () => ipcRenderer.invoke(IpcChannel.getExportSettings),
  setExportSettings: (settings) => ipcRenderer.invoke(IpcChannel.setExportSettings, settings),
  chooseExportFolder: () => ipcRenderer.invoke(IpcChannel.chooseExportFolder),
  getSettings: () => ipcRenderer.invoke(IpcChannel.getSettings),
  updateSettings: (changes) => ipcRenderer.invoke(IpcChannel.updateSettings, changes),
  saveOpenRouterApiKey: (key) => ipcRenderer.invoke(IpcChannel.saveOpenRouterApiKey, key),
  removeOpenRouterApiKey: () => ipcRenderer.invoke(IpcChannel.removeOpenRouterApiKey),
  openSettings: () => ipcRenderer.invoke(IpcChannel.openSettings),
  openPrivacySettings: (channel) => ipcRenderer.invoke(IpcChannel.openPrivacySettings, channel),
  getAssistantConfig: () => ipcRenderer.invoke(IpcChannel.getAssistantConfig),
  copyAssistantConfig: () => ipcRenderer.invoke(IpcChannel.copyAssistantConfig),
  getCallDetectionStatus: () => ipcRenderer.invoke(IpcChannel.getCallDetectionStatus),
  getShortcut: () => ipcRenderer.invoke(IpcChannel.getShortcut),
  changeShortcut: (accelerator) => ipcRenderer.invoke(IpcChannel.changeShortcut, accelerator),
  pauseShortcut: () => ipcRenderer.invoke(IpcChannel.pauseShortcut),
  resumeShortcut: () => ipcRenderer.invoke(IpcChannel.resumeShortcut),
  renameSpeaker: (meetingId, label, name) =>
    ipcRenderer.invoke(IpcChannel.renameSpeaker, meetingId, label, name),
  setUserNotes: (meetingId, notes) => ipcRenderer.invoke(IpcChannel.setUserNotes, meetingId, notes),
  stopMeeting: (meetingId) => ipcRenderer.invoke(IpcChannel.stopMeeting, meetingId),
  getProvisionalTranscript: (meetingId) =>
    ipcRenderer.invoke(IpcChannel.getProvisionalTranscript, meetingId),
  getSetupStatus: () => ipcRenderer.invoke(IpcChannel.getSetupStatus),
  downloadModels: () => ipcRenderer.invoke(IpcChannel.downloadModels),
  onSetupProgress(listener) {
    const forward = (_event: IpcRendererEvent, progress: DownloadProgress): void =>
      listener(progress)
    ipcRenderer.on(IpcChannel.setupProgress, forward)
    return () => ipcRenderer.off(IpcChannel.setupProgress, forward)
  },
  showContextMenu: (items) => ipcRenderer.invoke(IpcChannel.showContextMenu, items),
  confirm: (confirmation) => ipcRenderer.invoke(IpcChannel.confirm, confirmation),
  onHistoryCommand(listener) {
    historyListeners.add(listener)
    for (const command of pendingHistoryCommands.splice(0)) listener(command)
    return () => historyListeners.delete(listener)
  },
  takeNavigation: () => ipcRenderer.invoke(IpcChannel.takeNavigation),
  onNavigationRequested(listener) {
    const forward = (): void => listener()
    ipcRenderer.on(IpcChannel.navigationRequested, forward)
    return () => ipcRenderer.off(IpcChannel.navigationRequested, forward)
  },
  onEngineEvent(listener) {
    const forward = (_event: IpcRendererEvent, engineEvent: EngineEvent): void =>
      listener(engineEvent)
    ipcRenderer.on(IpcChannel.engineEvent, forward)
    return () => ipcRenderer.off(IpcChannel.engineEvent, forward)
  }
}

contextBridge.exposeInMainWorld('meetingCopilot', api)
