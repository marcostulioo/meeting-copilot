import type { Channel } from '../engine/types'

/** Why a recording may not be capturing what the User expects. */
export type WarningKind =
  /** getUserMedia/getDisplayMedia is waiting, most likely on a macOS permission prompt. */
  | 'permission-pending'
  /** macOS refused the Channel, or its track ended: a capture permission is missing. */
  | 'permission-missing'
  /** The Channel could not be opened for another reason. */
  | 'capture-failed'
  /** The engine's Channel silent warning: only zeros, or no frames, for a few seconds. */
  | 'channel-silent'
  /** Neither Channel delivered a frame for a few seconds: the capture itself stopped. */
  | 'no-audio'
  /** Starting or stopping the Meeting failed. */
  | 'recorder-failed'

export interface Warning {
  kind: WarningKind
  /** The Channel it is about; null when it is about the whole recording. */
  channel: Channel | null
  /** What the User reads, in the menu bar menu and the notification. */
  message: string
  /**
   * A soft warning is shown in the menu only: silent system audio is normal while nobody else
   * talks. The others also raise a notification.
   */
  soft: boolean
}

const CHANNEL_NAME: Record<Channel, string> = {
  microphone: 'the microphone',
  system: 'the system audio'
}

const PERMISSION: Record<Channel, string> = {
  microphone: 'Microphone',
  system: 'Screen & System Audio Recording › System Audio Recording Only'
}

/** Builds the warning the User sees for `kind` on `channel`. */
export function warningFor(kind: WarningKind, channel: Channel | null, detail?: string): Warning {
  const name = channel ? CHANNEL_NAME[channel] : 'the recording'
  const settings = channel ? `System Settings › Privacy & Security › ${PERMISSION[channel]}` : ''
  switch (kind) {
    case 'permission-pending':
      return {
        kind,
        channel,
        message: `Waiting for permission to record ${name}: answer the macOS prompt`,
        soft: false
      }
    case 'permission-missing':
      return {
        kind,
        channel,
        message: `Can't record ${name}: allow it in ${settings}`,
        soft: false
      }
    case 'capture-failed':
      return { kind, channel, message: `Can't record ${name}: ${detail}`, soft: false }
    case 'channel-silent':
      return channel === 'system'
        ? {
            kind,
            channel,
            message: 'No sound from the system audio (normal while nobody else talks)',
            soft: true
          }
        : { kind, channel, message: `No sound from ${name}: check it is not muted`, soft: false }
    case 'no-audio':
      return { kind, channel, message: 'No audio is arriving: the capture stopped', soft: false }
    case 'recorder-failed':
      return { kind, channel, message: detail ?? 'Recording failed', soft: false }
  }
}
