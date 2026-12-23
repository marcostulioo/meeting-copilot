import { BrowserWindow, ipcMain, session, type IpcMainEvent, type MessagePortMain } from 'electron'
import { join } from 'node:path'
import type { Channel } from '../engine'
import type { Capture } from '../recorder/recorder'
import { toSamples } from '../recorder/frames'
import { CaptureIpc, type CaptureReport } from '../shared/capture'

export interface CaptureHandlers {
  onFrame(channel: Channel, samples: Int16Array): void
  onReport(report: CaptureReport): void
}

/** The capture window's own session, so the media grants below apply to it alone. */
const CAPTURE_PARTITION = 'capture'

let sessionReady = false

/**
 * Lets the capture window's session open the microphone and loopback system audio. The
 * loopback grant must carry a video source or Chromium rejects it; the requesting frame itself
 * is one that needs no Screen Recording permission, and the page stops its video track.
 */
function prepareCaptureSession(): Electron.Session {
  const captureSession = session.fromPartition(CAPTURE_PARTITION)
  if (sessionReady) return captureSession
  sessionReady = true
  captureSession.setDisplayMediaRequestHandler((request, callback) => {
    if (!request.frame) return callback(null)
    callback({ video: request.frame, audio: 'loopback' })
  })
  captureSession.setPermissionRequestHandler((_webContents, permission, callback) =>
    callback(permission === 'media' || permission === 'display-capture')
  )
  captureSession.setPermissionCheckHandler(
    (_webContents, permission) => permission === 'media' || permission === 'display-capture'
  )
  return captureSession
}

/**
 * The hidden capture window as the recorder's Capture: `open` creates the window (a renderer
 * that runs getUserMedia, getDisplayMedia and one AudioWorklet per Channel), `close` destroys
 * it, so nothing of it stays in memory between Meetings. Frames arrive on one MessagePort per
 * Channel whose other end lives in that Channel's worklet.
 */
export function captureWindow(handlers: CaptureHandlers): Capture {
  let window: BrowserWindow | undefined
  let ports: MessagePortMain[] = []

  const fromWindow = (event: IpcMainEvent): boolean =>
    window !== undefined && !window.isDestroyed() && event.sender === window.webContents

  function onPort(event: IpcMainEvent, { channel }: { channel: Channel }): void {
    if (!fromWindow(event)) return
    const [port] = event.ports
    ports.push(port)
    port.on('message', ({ data }) => {
      const samples = toSamples(data)
      if (samples) handlers.onFrame(channel, samples)
    })
    port.start()
  }

  function onReport(event: IpcMainEvent, report: CaptureReport): void {
    if (fromWindow(event)) handlers.onReport(report)
  }

  return {
    open() {
      if (window) return
      ipcMain.on(CaptureIpc.port, onPort)
      ipcMain.on(CaptureIpc.report, onReport)
      window = new BrowserWindow({
        show: false,
        webPreferences: {
          preload: join(__dirname, '../preload/capture.js'),
          sandbox: true,
          contextIsolation: true,
          session: prepareCaptureSession(),
          // A hidden window is throttled by default; audio must keep flowing.
          backgroundThrottling: false
        }
      })
      window.webContents.on('render-process-gone', (_event, details) => {
        for (const channel of ['microphone', 'system'] as const) {
          handlers.onReport({
            type: 'failed',
            channel,
            message: `capture stopped (${details.reason})`
          })
        }
      })
      if (process.env.ELECTRON_RENDERER_URL) {
        void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/capture.html`)
      } else {
        void window.loadFile(join(__dirname, '../renderer/capture.html'))
      }
    },
    close() {
      ipcMain.off(CaptureIpc.port, onPort)
      ipcMain.off(CaptureIpc.report, onReport)
      for (const port of ports) port.close()
      ports = []
      if (window && !window.isDestroyed()) window.destroy()
      window = undefined
    }
  }
}
