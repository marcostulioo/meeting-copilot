import type { Channel } from '../engine/types'

/** Why a Meeting being recorded may not be capturing what the User expects. */
export type WarningKind =
  /** getUserMedia/getDisplayMedia is waiting, most likely on a macOS permission prompt. */
  | 'permission-pending'
  /** macOS refused the Channel: a capture permission is missing. */
  | 'permission-missing'
  /**
   * The Channel's track ended: how macOS reacts when System Audio Recording is not allowed, or
   * a microphone that was unplugged.
   */
  | 'channel-ended'
  /** The Channel could not be opened, or the whole capture stopped, for another reason. */
  | 'capture-failed'
  /** The engine's Channel silent warning: only zeros, or no frames, for a few seconds. */
  | 'channel-silent'
  /**
   * The Channel silent warning for both Channels at once: neither delivered a frame for a few
   * seconds, so no audio time advanced and the engine can't see it.
   */
  | 'all-channels-silent'
  /** Starting or stopping the Meeting failed. */
  | 'start-or-stop-failed'

export interface Warning {
  kind: WarningKind
  /** The Channel it is about; null when it is about the Meeting as a whole. */
  channel: Channel | null
  /** What the User reads, in the menu bar menu and the notification. */
  message: string
  /**
   * A soft warning is listed in the menu only, with no notification and no ⚠ in the menu bar:
   * silent system audio is normal while nobody else talks.
   */
  soft: boolean
}

const CHANNEL_NAME: Record<Channel, string> = {
  microphone: 'the microphone',
  system: 'the system audio'
}

const SETTINGS: Record<Channel, string> = {
  microphone: 'System Settings › Privacy & Security › Microphone',
  system:
    'System Settings › Privacy & Security › Screen & System Audio Recording › System Audio Recording Only'
}

/**
 * Links that open each Channel's pane in System Settings › Privacy & Security. The anchors are
 * the ones System Settings lists for these panes on macOS 26 (Privacy_AudioCapture is the
 * "System Audio Recording Only" list of the Screen & System Audio Recording pane).
 */
const PRIVACY_SETTINGS_URL: Record<Channel, string> = {
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  system: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture'
}

/** The link that opens the System Settings pane where the User allows recording `channel`. */
export function privacySettingsUrl(channel: Channel): string {
  // The renderer names the Channel: refuse anything else rather than open an unknown link.
  if (!Object.hasOwn(PRIVACY_SETTINGS_URL, channel)) throw new Error(`Unknown Channel: ${channel}`)
  return PRIVACY_SETTINGS_URL[channel]
}

/**
 * Whether the warning asks the User to allow a capture permission in System Settings, which the
 * Settings window explains, with a link to each pane.
 */
export const needsPermission = (warning: Warning): boolean =>
  warning.kind === 'permission-missing' || warning.kind === 'channel-ended'

/** The warning the User sees about `channel` (null: the Meeting as a whole). */
export function warningFor(kind: WarningKind, channel: Channel | null, detail?: string): Warning {
  const name = channel ? CHANNEL_NAME[channel] : 'the Meeting'
  const settings = channel ? SETTINGS[channel] : ''
  const problem = (message: string): Warning => ({ kind, channel, message, soft: false })
  switch (kind) {
    case 'permission-pending':
      return problem(`Waiting for permission to record ${name}: answer the macOS prompt`)
    case 'permission-missing':
      return problem(`Can't record ${name}: allow it in ${settings}`)
    case 'channel-ended':
      return channel === 'microphone'
        ? problem(`The microphone stopped: check it is connected and allowed in ${settings}`)
        : problem(`Can't record ${name}: allow it in ${settings}`)
    case 'capture-failed':
      return problem(`Can't record ${name}: ${detail ?? 'unknown error'}`)
    case 'channel-silent':
      return channel === 'system'
        ? {
            kind,
            channel,
            message: 'No sound from the system audio (normal while nobody else talks)',
            soft: true
          }
        : problem(`No sound from ${name}: check it is not muted`)
    case 'all-channels-silent':
      return problem('No audio from either Channel: the capture stopped')
    case 'start-or-stop-failed':
      return problem(detail ?? 'Starting or stopping the Meeting failed')
  }
}
