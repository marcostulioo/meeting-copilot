import { existsSync } from 'node:fs'

const KNOWN_LOCATIONS = ['/opt/homebrew/bin/whisper-server', '/usr/local/bin/whisper-server']

/**
 * Where to find whisper-server: WHISPER_SERVER_PATH if set, otherwise Homebrew's
 * install location (apps launched from Finder don't get Homebrew on their PATH),
 * otherwise whatever `whisper-server` resolves to on the PATH.
 */
export function defaultWhisperServerPath(): string {
  return process.env.WHISPER_SERVER_PATH || KNOWN_LOCATIONS.find((path) => existsSync(path)) || 'whisper-server'
}
