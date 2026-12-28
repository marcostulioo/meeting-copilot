/**
 * The SF Symbols of the native context menus' items (`ContextMenuItem.symbol`), one per kind of
 * command so the same command looks the same in every menu. The main process draws them.
 */
export const MENU_SYMBOL = {
  rename: 'pencil',
  moveToFolder: 'folder',
  copy: 'doc.on.doc',
  transcribeAgain: 'arrow.clockwise',
  moveToTrash: 'trash',
  /** Deleting for good, which the Trash can't undo. */
  deleteNow: 'xmark.bin',
  restore: 'arrow.uturn.backward'
} as const
