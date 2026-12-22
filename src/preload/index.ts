import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { EngineEvent } from '../engine/types'
import { IpcChannel, type MeetingCopilotApi } from '../shared/ipc'

const api: MeetingCopilotApi = {
  listMeetings: () => ipcRenderer.invoke(IpcChannel.listMeetings),
  getMeeting: (id) => ipcRenderer.invoke(IpcChannel.getMeeting, id),
  importAudioFiles: () => ipcRenderer.invoke(IpcChannel.importAudioFiles),
  onEngineEvent(listener) {
    const forward = (_event: IpcRendererEvent, engineEvent: EngineEvent): void => listener(engineEvent)
    ipcRenderer.on(IpcChannel.engineEvent, forward)
    return () => ipcRenderer.off(IpcChannel.engineEvent, forward)
  }
}

contextBridge.exposeInMainWorld('meetingCopilot', api)
