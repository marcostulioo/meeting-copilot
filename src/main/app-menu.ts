import type { MenuItemConstructorOptions } from 'electron'
import type { HistoryCommand } from '../shared/ipc'

export interface AppMenuActions {
  openSettings(): void
  /** Opens (or focuses) the history window and has it run the command. */
  historyCommand(command: HistoryCommand): void
}

/**
 * The app menu, shown while one of the app's windows is in front: Settings… (⌘,) in the app's
 * menu, the history's commands in File, and the standard Edit, View and Window menus (Edit is
 * what makes ⌘C, ⌘V and ⌘A work in text fields).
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
          label: 'Copy as Context…',
          click: () => actions.historyCommand('copy-as-context')
        },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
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
