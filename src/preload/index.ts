import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { EngineEvent } from '../engine/types'
import type { DownloadProgress } from '../setup/types'
import { IpcChannel, type MeetingCopilotApi } from '../shared/ipc'

const api: MeetingCopilotApi = {
  listMeetings: () => ipcRenderer.invoke(IpcChannel.listMeetings),
  getMeeting: (id) => ipcRenderer.invoke(IpcChannel.getMeeting, id),
  searchMeetings: (query) => ipcRenderer.invoke(IpcChannel.searchMeetings, query),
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
  getShortcut: () => ipcRenderer.invoke(IpcChannel.getShortcut),
  changeShortcut: (accelerator) => ipcRenderer.invoke(IpcChannel.changeShortcut, accelerator),
  pauseShortcut: () => ipcRenderer.invoke(IpcChannel.pauseShortcut),
  resumeShortcut: () => ipcRenderer.invoke(IpcChannel.resumeShortcut),
  renameSpeaker: (meetingId, label, name) =>
    ipcRenderer.invoke(IpcChannel.renameSpeaker, meetingId, label, name),
  setUserNotes: (meetingId, notes) =>
    ipcRenderer.invoke(IpcChannel.setUserNotes, meetingId, notes),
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
  onEngineEvent(listener) {
    const forward = (_event: IpcRendererEvent, engineEvent: EngineEvent): void =>
      listener(engineEvent)
    ipcRenderer.on(IpcChannel.engineEvent, forward)
    return () => ipcRenderer.off(IpcChannel.engineEvent, forward)
  }
}

contextBridge.exposeInMainWorld('meetingCopilot', api)
