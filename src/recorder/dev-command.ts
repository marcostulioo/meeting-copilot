/**
 * What `kill -USR2 <pid>` does when the app runs from source. Scripts can't press the
 * shortcut or click the menu bar, so they signal the app instead: with no command file the
 * signal toggles recording (scripts/check-capture.sh); otherwise the file names the action
 * (the memory benchmark opens and closes the history window and imports its clip this way).
 */
export type DevCommand =
  | { type: 'toggle' }
  | { type: 'open-history' }
  | { type: 'close-windows' }
  /** Imports an audio file, as dropping it on the history window would. */
  | { type: 'import'; path: string }

/** Name of the command file, in the app's data folder. */
export const DEV_COMMAND_FILE = 'dev-command'

/**
 * The command a SIGUSR2 asks for, from the command file's contents (undefined when there is
 * no file): one line, `toggle`, `open-history`, `close-windows` or `import <path>`. Unknown
 * commands are refused, so a typo never toggles recording by surprise.
 */
export function parseDevCommand(contents: string | undefined): DevCommand | undefined {
  const line = (contents ?? '').trim()
  if (line === '' || line === 'toggle') return { type: 'toggle' }
  if (line === 'open-history' || line === 'close-windows') return { type: line }
  const importing = /^import\s+(\S.*)$/.exec(line)
  if (importing) return { type: 'import', path: importing[1] }
  return undefined
}
