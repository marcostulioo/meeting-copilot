import type { MenuItemConstructorOptions } from 'electron'
import type { ContextMenuItem } from '../shared/ipc'

/**
 * The native menu template for the items a window described: each chosen item calls `choose`
 * with its id. Drawing only; the window decides what an id does.
 */
export function contextMenuTemplate(
  items: ContextMenuItem[],
  choose: (id: string) => void
): MenuItemConstructorOptions[] {
  return items.map((item): MenuItemConstructorOptions => {
    if (item.type === 'separator') return { type: 'separator' }
    const { id, label, enabled = true, checked, submenu } = item
    return {
      label,
      enabled,
      ...(checked !== undefined && { type: 'checkbox', checked }),
      ...(submenu
        ? { submenu: contextMenuTemplate(submenu, choose) }
        : { click: () => id !== undefined && choose(id) })
    }
  })
}
