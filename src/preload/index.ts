import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { EngineEvent } from '../engine/types'
import { IpcChannel, type MeetingCopilotApi } from '../shared/ipc'

const api: MeetingCopilotApi = {
  listMeetings: () => ipcRenderer.invoke(IpcChannel.listMeetings),
  getMeeting: (id) => ipcRenderer.invoke(IpcChannel.getMeeting, id),
  searchMeetings: (query) => ipcRenderer.invoke(IpcChannel.searchMeetings, query),
  deleteMeeting: (id) => ipcRenderer.invoke(IpcChannel.deleteMeeting, id),
  importAudioFiles: () => ipcRenderer.invoke(IpcChannel.importAudioFiles),
  regenerateSummary: (id) => ipcRenderer.invoke(IpcChannel.regenerateSummary, id),
  renameMeeting: (id, title) => ipcRenderer.invoke(IpcChannel.renameMeeting, id, title),
  exportMeeting: (id) => ipcRenderer.invoke(IpcChannel.exportMeeting, id),
  copyMeetingText: (id, part) => ipcRenderer.invoke(IpcChannel.copyMeetingText, id, part),
  getExportSettings: () => ipcRenderer.invoke(IpcChannel.getExportSettings),
  setExportSettings: (settings) => ipcRenderer.invoke(IpcChannel.setExportSettings, settings),
  chooseExportFolder: () => ipcRenderer.invoke(IpcChannel.chooseExportFolder),
  onEngineEvent(listener) {
    const forward = (_event: IpcRendererEvent, engineEvent: EngineEvent): void =>
      listener(engineEvent)
    ipcRenderer.on(IpcChannel.engineEvent, forward)
    return () => ipcRenderer.off(IpcChannel.engineEvent, forward)
  }
}

contextBridge.exposeInMainWorld('meetingCopilot', api)
