import type { MenuItemConstructorOptions } from 'electron'
import type { HistoryCommand } from '../shared/ipc'

export interface AppMenuActions {
  openSettings(): void
  /** Opens (or focuses) the history window and has it run the command. */
  historyCommand(command: HistoryCommand): void
  /**
   * Has the history window run the command when it is the window in front, and does nothing
   * otherwise: for commands about what it shows (its search field, the Meeting open in it).
   */
  frontHistoryCommand(command: HistoryCommand): void
}

/** The detail's tabs in View, with Cmd+1…3 (the window gets them as commands, not keys). */
const TABS = [
  ['Summary', 'show-summary'],
  ['Notes', 'show-notes'],
  ['Transcript', 'show-transcript']
] as const

/**
 * The app menu, shown while one of the app's windows is in front: Settings… (⌘,) in the app's
 * menu, the history's commands in File, the standard Edit menu (what makes ⌘C, ⌘V and ⌘A work in
 * text fields) with Search Meetings (⌘F), View with the command bar (⌘K) and the detail's tabs
 * (⌘1…3), and the standard Window menu. Every command the history window has a shortcut for is
 * listed here with it, so the menu shows the shortcuts and is their one source: the menu takes the
 * keys before the page sees them.
 */
export function appMenuTemplate(
  appName: string,
  actions: AppMenuActions,
  { dev }: { dev: boolean }
): MenuItemConstructorOptions[] {
  return [
    {
      label: appName,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CommandOrControl+,', click: actions.openSettings },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        {
          label: 'Import Audio…',
          accelerator: 'CommandOrControl+O',
          click: () => actions.historyCommand('import-audio')
        },
        {
          label: 'New Folder',
          accelerator: 'Shift+CommandOrControl+N',
          click: () => actions.historyCommand('new-folder')
        },
        { type: 'separator' },
        {
          label: 'Copy Meeting as Context',
          accelerator: 'Shift+CommandOrControl+C',
          click: () => actions.frontHistoryCommand('copy-meeting-as-context')
        },
        {
          label: 'Copy Meetings as Context…',
          click: () => actions.historyCommand('copy-as-context')
        },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
        { type: 'separator' },
        {
          label: 'Search Meetings',
          accelerator: 'CommandOrControl+F',
          click: () => actions.frontHistoryCommand('find')
        }
      ]
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Command Bar…',
          accelerator: 'CommandOrControl+K',
          click: () => actions.historyCommand('command-bar')
        },
        { type: 'separator' },
        ...TABS.map(([label, command], index): MenuItemConstructorOptions => ({
          label,
          accelerator: `CommandOrControl+${index + 1}`,
          click: () => actions.frontHistoryCommand(command)
        })),
        { type: 'separator' },
        ...(dev
          ? ([
              { role: 'reload' },
              { role: 'toggleDevTools' },
              { type: 'separator' }
            ] satisfies MenuItemConstructorOptions[])
          : []),
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
}
