import type { Channel } from '../../../engine/types'
import type { CaptureReport } from '../../../shared/capture'

/** The parts of a MediaStreamTrack the capture uses. */
export interface MediaTrackLike {
  readonly kind: string
  readonly readyState: string
  stop(): void
  addEventListener(type: 'ended', listener: () => void): void
}

/** The parts of a MediaStream the capture uses. */
export interface MediaStreamLike {
  getAudioTracks(): MediaTrackLike[]
  getVideoTracks(): MediaTrackLike[]
}

/** What the capture needs from the browser and the preload; the entry file supplies the real ones. */
export interface CaptureEnvironment {
  /** Sets up what every Channel needs first: the AudioContext and its worklet module. */
  prepare(): Promise<void>
  /** getUserMedia with the microphone, raw (no echo cancellation or gain control). */
  openMicrophone(): Promise<MediaStreamLike>
  /** getDisplayMedia, which the main process answers with loopback system audio. */
  openSystemAudio(): Promise<MediaStreamLike>
  /** Wires the track to its Channel's AudioWorklet, whose port goes to the main process. */
  connect(channel: Channel, track: MediaTrackLike): Promise<void>
  /** Tells the main process about the Channel. */
  report(report: CaptureReport): void
}

export interface RunningCapture {
  /** Stops every track the capture opened. */
  stop(): void
}

/** How long opening a Channel may take before it is reported as pending. */
const PENDING_AFTER_MS = 5_000

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * Opens the microphone and the system audio and connects each to its worklet. Both Channels
 * open at the same time: a permission prompt nobody answers holds up one Channel, not both, and
 * is reported as pending after a few seconds. A refusal, an ended track (how macOS reacts when
 * System Audio Recording is not allowed) or any other failure is reported for the main process
 * to show the User, as is an audio graph that can't be prepared (both Channels fail). Resolves
 * once both Channels have settled.
 */
export async function startCapture(env: CaptureEnvironment): Promise<RunningCapture> {
  const tracks: MediaTrackLike[] = []
  const stop = (): void => {
    for (const track of tracks) track.stop()
  }

  try {
    await env.prepare()
  } catch (error) {
    // Without the audio graph neither Channel can deliver frames.
    for (const channel of ['microphone', 'system'] as const) {
      env.report({ type: 'failed', channel, message: errorMessage(error) })
    }
    return { stop }
  }

  async function open(channel: Channel, request: () => Promise<MediaStreamLike>): Promise<void> {
    const pending = setTimeout(() => env.report({ type: 'pending', channel }), PENDING_AFTER_MS)
    try {
      const stream = await request().finally(() => clearTimeout(pending))
      // The system audio grant needs a video source too (the capture window's own frame).
      for (const video of stream.getVideoTracks()) video.stop()
      const [track] = stream.getAudioTracks()
      if (!track) throw new Error('No audio track came with it')
      tracks.push(track)
      track.addEventListener('ended', () => env.report({ type: 'ended', channel }))
      await env.connect(channel, track)
      env.report({ type: 'opened', channel })
      if (track.readyState === 'ended') env.report({ type: 'ended', channel })
    } catch (error) {
      env.report(
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? { type: 'denied', channel }
          : { type: 'failed', channel, message: errorMessage(error) }
      )
    }
  }

  await Promise.all([
    open('microphone', () => env.openMicrophone()),
    open('system', () => env.openSystemAudio())
  ])
  return { stop }
}
