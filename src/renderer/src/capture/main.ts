// Entry of the hidden capture window (capture.html), created only while a Meeting records.
// Supplies the browser's real media APIs to startCapture; the logic lives in capture-session.ts.
import type { Channel } from '../../../engine/types'
import type { CapturePortMessage, CaptureReport } from '../../../shared/capture'
import { startCapture, type MediaTrackLike } from './capture-session'
import workletUrl from './pcm-worklet.ts?worker&url'

declare global {
  interface Window {
    /** Exposed by the capture window's preload (src/preload/capture.ts). */
    captureBridge: { report(report: CaptureReport): void }
  }
}

async function main(): Promise<void> {
  const context = new AudioContext()
  await context.audioWorklet.addModule(workletUrl)
  await context.resume()
  // Pulls the worklets through the graph without playing anything back.
  const mute = context.createGain()
  mute.gain.value = 0
  mute.connect(context.destination)

  await startCapture({
    openMicrophone: () =>
      navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      }),
    // getDisplayMedia needs video; the main process grants this window's own frame with it.
    openSystemAudio: () => navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }),
    async connect(channel: Channel, track: MediaTrackLike) {
      const source = context.createMediaStreamSource(new MediaStream([track as MediaStreamTrack]))
      const node = new AudioWorkletNode(context, 'pcm16k', {
        numberOfOutputs: 1,
        outputChannelCount: [1]
      })
      const { port1, port2 } = new MessageChannel()
      node.port.postMessage({ port: port1 }, [port1])
      // The preload forwards the other end to the main process (contextBridge can't carry ports).
      const message: CapturePortMessage = { type: 'capture-port', channel }
      window.postMessage(message, '*', [port2])
      source.connect(node).connect(mute)
    },
    report: (report) => window.captureBridge.report(report)
  })
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  for (const channel of ['microphone', 'system'] as const) {
    window.captureBridge.report({ type: 'failed', channel, message })
  }
})
