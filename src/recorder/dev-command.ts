import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/**
 * What `kill -USR2 <pid>` does when the app runs from source (`npm run dev`, `start:mac`).
 * Scripts can't press the shortcut or click the menu bar, so they signal the app instead: with
 * no command file the signal toggles recording (scripts/check-capture.sh); otherwise the file
 * names the action (the memory benchmark opens and closes the history window and imports its
 * clip this way). Only the User's own processes can signal the app or write its data folder.
 */
export type DevCommand =
  | { type: 'toggle' }
  | { type: 'open-history' }
  | { type: 'close-windows' }
  /** Imports an audio file, as dropping it on the history window would. */
  | { type: 'import'; path: string }
  /** Turns "Offer to record calls" on or off, as Settings would (starts or stops its helper). */
  | { type: 'call-detection'; on: boolean }
  /** Searches Meetings, as typing in the history window would (the benchmark's searching phase). */
  | { type: 'search'; query: string }

/**
 * Whether the app listens for SIGUSR2: always when run from source; in the packaged app only
 * with MEETING_COPILOT_DEV_COMMANDS=1, so the scripted checks (capture, memory benchmark, import)
 * can drive the installed app too, while an everyday launch from Finder ignores the signal.
 */
export function devCommandsEnabled({
  isPackaged,
  env
}: {
  isPackaged: boolean
  env: Record<string, string | undefined>
}): boolean {
  return !isPackaged || env.MEETING_COPILOT_DEV_COMMANDS === '1'
}

/** Name of the command file, in the app's data folder. */
export const DEV_COMMAND_FILE = 'dev-command'

/**
 * The command a SIGUSR2 asks for, from the command file's contents (undefined when there is
 * no file): one line, `toggle`, `open-history`, `close-windows`, `import <path>`,
 * `call-detection on|off` or `search <query>`. Unknown commands are refused, so a typo never
 * toggles recording by surprise.
 */
export function parseDevCommand(contents: string | undefined): DevCommand | undefined {
  const line = (contents ?? '').trim()
  if (line === '' || line === 'toggle') return { type: 'toggle' }
  if (line === 'open-history' || line === 'close-windows') return { type: line }
  const importing = /^import\s+(\S.*)$/.exec(line)
  if (importing) return { type: 'import', path: importing[1] }
  const calls = /^call-detection (on|off)$/.exec(line)
  if (calls) return { type: 'call-detection', on: calls[1] === 'on' }
  const searching = /^search\s+(\S.*)$/.exec(line)
  if (searching) return { type: 'search', query: searching[1] }
  return undefined
}

/**
 * Reads and deletes the command file in `dataDir`, then parses it (see `parseDevCommand`).
 * `contents` is what the file said, for the log. A file that can't be deleted still runs its
 * command once; a file that can't be read (other than missing) runs nothing.
 */
export function takeDevCommand(dataDir: string): {
  command: DevCommand | undefined
  contents: string | undefined
} {
  const file = join(dataDir, DEV_COMMAND_FILE)
  let contents: string | undefined
  try {
    contents = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { command: parseDevCommand(undefined), contents: undefined }
    }
    return { command: undefined, contents: `unreadable: ${(error as Error).message}` }
  }
  try {
    rmSync(file, { force: true })
  } catch {
    // Left in place, it would repeat on the next signal; the command still runs now.
  }
  return { command: parseDevCommand(contents), contents }
}
