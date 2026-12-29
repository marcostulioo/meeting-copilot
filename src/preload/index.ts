import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { EngineEvent } from '../engine/types'
import type { DownloadProgress } from '../setup/types'
import {
  IpcChannel,
  type HistoryCommand,
  type MeetingCopilotApi,
  type Navigation
} from '../shared/ipc'

/**
 * A message the main process sends this page (see `sendToPage` in main/windows.ts). It can
 * arrive before the page subscribes, e.g. File › Import Audio… or a recent Meeting with no window
 * open: those wait here and go to the first subscriber.
 */
function bufferedChannel<T>(channel: string): (listener: (message: T) => void) => () => void {
  const listeners = new Set<(message: T) => void>()
  const pending: T[] = []
  ipcRenderer.on(channel, (_event: IpcRendererEvent, message: T) => {
    if (listeners.size === 0) pending.push(message)
    for (const listener of listeners) listener(message)
  })
  return (listener) => {
    listeners.add(listener)
    for (const message of pending.splice(0)) listener(message)
    return () => listeners.delete(listener)
  }
}
const onHistoryCommand = bufferedChannel<HistoryCommand>(IpcChannel.historyCommand)
const onNavigate = bufferedChannel<Navigation>(IpcChannel.navigate)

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
  trashMeeting: (id) => ipcRenderer.invoke(IpcChannel.trashMeeting, id),
  restoreMeeting: (id) => ipcRenderer.invoke(IpcChannel.restoreMeeting, id),
  listTrash: () => ipcRenderer.invoke(IpcChannel.listTrash),
  emptyTrash: () => ipcRenderer.invoke(IpcChannel.emptyTrash),
  finishMeeting: (id) => ipcRenderer.invoke(IpcChannel.finishMeeting, id),
  retranscribeMeeting: (id) => ipcRenderer.invoke(IpcChannel.retranscribeMeeting, id),
  importAudioFiles: () => ipcRenderer.invoke(IpcChannel.importAudioFiles),
  regenerateSummary: (id) => ipcRenderer.invoke(IpcChannel.regenerateSummary, id),
  setSummaryTemplate: (meetingId, template) =>
    ipcRenderer.invoke(IpcChannel.setSummaryTemplate, meetingId, template),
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
  saveGroqApiKey: (key) => ipcRenderer.invoke(IpcChannel.saveGroqApiKey, key),
  removeGroqApiKey: () => ipcRenderer.invoke(IpcChannel.removeGroqApiKey),
  openSettings: () => ipcRenderer.invoke(IpcChannel.openSettings),
  openPrivacySettings: (channel) => ipcRenderer.invoke(IpcChannel.openPrivacySettings, channel),
  getAssistantConfig: () => ipcRenderer.invoke(IpcChannel.getAssistantConfig),
  copyAssistantConfig: () => ipcRenderer.invoke(IpcChannel.copyAssistantConfig),
  getCallDetectionStatus: () => ipcRenderer.invoke(IpcChannel.getCallDetectionStatus),
  getShortcut: () => ipcRenderer.invoke(IpcChannel.getShortcut),
  changeShortcut: (accelerator) => ipcRenderer.invoke(IpcChannel.changeShortcut, accelerator),
  pauseShortcut: () => ipcRenderer.invoke(IpcChannel.pauseShortcut),
  resumeShortcut: () => ipcRenderer.invoke(IpcChannel.resumeShortcut),
  getMarkShortcut: () => ipcRenderer.invoke(IpcChannel.getMarkShortcut),
  changeMarkShortcut: (accelerator) =>
    ipcRenderer.invoke(IpcChannel.changeMarkShortcut, accelerator),
  markMoment: (meetingId) => ipcRenderer.invoke(IpcChannel.markMoment, meetingId),
  getFloatingWindowMode: () => ipcRenderer.invoke(IpcChannel.getFloatingWindowMode),
  setFloatingWindowMode: (mode) => ipcRenderer.invoke(IpcChannel.setFloatingWindowMode, mode),
  setFloatingWindowExpanded: (expanded) =>
    ipcRenderer.invoke(IpcChannel.setFloatingWindowExpanded, expanded),
  renameSpeaker: (meetingId, label, name) =>
    ipcRenderer.invoke(IpcChannel.renameSpeaker, meetingId, label, name),
  setParticipants: (meetingId, names) =>
    ipcRenderer.invoke(IpcChannel.setParticipants, meetingId, names),
  acceptNameSuggestion: (meetingId, label, name) =>
    ipcRenderer.invoke(IpcChannel.acceptNameSuggestion, meetingId, label, name),
  dismissNameSuggestion: (meetingId, label, name) =>
    ipcRenderer.invoke(IpcChannel.dismissNameSuggestion, meetingId, label, name),
  setUserNotes: (meetingId, notes) => ipcRenderer.invoke(IpcChannel.setUserNotes, meetingId, notes),
  setActionItemDone: (meetingId, text, done) =>
    ipcRenderer.invoke(IpcChannel.setActionItemDone, meetingId, text, done),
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
  onHistoryCommand,
  onNavigate,
  onEngineEvent(listener) {
    const forward = (_event: IpcRendererEvent, engineEvent: EngineEvent): void =>
      listener(engineEvent)
    ipcRenderer.on(IpcChannel.engineEvent, forward)
    return () => ipcRenderer.off(IpcChannel.engineEvent, forward)
  }
}

contextBridge.exposeInMainWorld('meetingCopilot', api)
