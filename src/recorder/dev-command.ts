/**
 * What `kill -USR2 <pid>` does when the app runs from source. Scripts can't press the
 * shortcut or click the menu bar, so they signal the app instead: with no command file the
 * signal toggles recording (scripts/check-capture.sh); otherwise the file names the action
 * (the memory benchmark opens and closes the history window this way).
 */
export type DevCommand = 'toggle' | 'open-history' | 'close-windows'

const COMMANDS: readonly DevCommand[] = ['toggle', 'open-history', 'close-windows']

/** Name of the command file, in the app's data folder. */
export const DEV_COMMAND_FILE = 'dev-command'

/**
 * The command a SIGUSR2 asks for, from the command file's contents (undefined when there is
 * no file). Unknown commands are refused, so a typo never toggles recording by surprise.
 */
export function parseDevCommand(contents: string | undefined): DevCommand | undefined {
  if (contents === undefined) return 'toggle'
  const command = contents.trim()
  if (command === '') return 'toggle'
  return COMMANDS.find((known) => known === command)
}
