// Contract between the hidden capture renderer and the main process. Types and channel names
// only: the logic lives in src/recorder (main side) and src/renderer/capture (renderer side).
import type { Channel } from '../engine/types'

export const CaptureIpc = {
  /** A MessagePort whose other end lives in a Channel's AudioWorklet; it carries the frames. */
  port: 'capture:port',
  /** A CaptureReport about one Channel. */
  report: 'capture:report'
} as const

/**
 * What the capture renderer tells the main process about opening a Channel. Frames themselves
 * travel on the Channel's MessagePort as 16 kHz mono Int16Array copies.
 */
export type CaptureReport =
  /** getUserMedia/getDisplayMedia hasn't settled after a few seconds: likely a macOS prompt. */
  | { type: 'pending'; channel: Channel }
  /** The Channel is open and its frames are on the way. */
  | { type: 'opened'; channel: Channel }
  /** macOS refused the Channel (NotAllowedError): a permission is missing. */
  | { type: 'denied'; channel: Channel }
  /** The Channel's track ended while recording: a permission is missing or the device went away. */
  | { type: 'ended'; channel: Channel }
  /** Opening the Channel failed for another reason. */
  | { type: 'failed'; channel: Channel; message: string }

/** What the main-world capture page posts to its preload to forward a Channel's port. */
export interface CapturePortMessage {
  type: 'capture-port'
  channel: Channel
}
