import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import type { ContextMenuItem } from '../shared/ipc'

export interface ContextMenuOptions {
  /** Called with the id of the item the User chose. */
  choose(id: string): void
  /**
   * The image of an SF Symbol, or undefined where it can't be drawn (an older macOS, or another
   * platform): the item is then shown without an icon.
   */
  symbol(name: string): NativeImage | undefined
}

/**
 * The native menu template for the items a window described: each with its SF Symbol where it
 * names one and it can be drawn, and each chosen item calls `choose` with its id. Drawing only;
 * the window decides what an id does.
 */
export function contextMenuTemplate(
  items: ContextMenuItem[],
  options: ContextMenuOptions
): MenuItemConstructorOptions[] {
  return items.map((item): MenuItemConstructorOptions => {
    if (item.type === 'separator') return { type: 'separator' }
    const { id, label, enabled = true, checked, submenu, symbol } = item
    const icon = symbol === undefined ? undefined : options.symbol(symbol)
    return {
      label,
      enabled,
      ...(icon && { icon }),
      ...(checked !== undefined && { type: 'checkbox', checked }),
      ...(submenu
        ? { submenu: contextMenuTemplate(submenu, options) }
        : { click: () => id !== undefined && options.choose(id) })
    }
  })
}
