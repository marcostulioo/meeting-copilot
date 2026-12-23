// Preload of the hidden capture window. Forwards each Channel's MessagePort from the page to
// the main process (contextBridge can't carry ports, window.postMessage can) and its reports.
import { contextBridge, ipcRenderer } from 'electron'
import { CaptureIpc, type CapturePortMessage, type CaptureReport } from '../shared/capture'

contextBridge.exposeInMainWorld('captureBridge', {
  report: (report: CaptureReport) => ipcRenderer.send(CaptureIpc.report, report)
})

window.addEventListener('message', (event: MessageEvent<CapturePortMessage>) => {
  // Only the page itself, never a frame inside it.
  if (event.source !== window || event.data?.type !== 'capture-port') return
  ipcRenderer.postMessage(CaptureIpc.port, { channel: event.data.channel }, [...event.ports])
})
