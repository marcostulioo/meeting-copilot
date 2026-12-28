import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import type { TrayActionEntry, TrayMenuEntry } from './tray-view'

export interface TrayMenuOptions {
  /**
   * The image of an SF Symbol, or undefined where it can't be drawn (an older macOS, or another
   * platform): the item is then shown without an icon.
   */
  symbol(name: string): NativeImage | undefined
  /** Called with the entry of the item the User clicked. */
  onSelect(entry: TrayActionEntry): void
}

/**
 * The tray's TrayMenuEntry list as an Electron menu template: labels, SF Symbol icons where they
 * can be drawn, the shortcut shown (not registered) next to its item, and clicks handed back.
 * Pure, so the main process only builds the menu from it.
 */
export function trayMenuTemplate(
  menu: TrayMenuEntry[],
  { symbol, onSelect }: TrayMenuOptions
): MenuItemConstructorOptions[] {
  const iconOf = (name: string | undefined): { icon?: NativeImage } => {
    const icon = name === undefined ? undefined : symbol(name)
    return icon === undefined ? {} : { icon }
  }

  return menu.map((entry): MenuItemConstructorOptions => {
    switch (entry.type) {
      case 'separator':
        return { type: 'separator' }
      case 'header':
        return { type: 'header', label: entry.label }
      case 'info':
        return { label: entry.label, enabled: false, ...iconOf(entry.symbol) }
      case 'action':
        return {
          label: entry.label,
          ...(entry.sublabel && { sublabel: entry.sublabel }),
          enabled: entry.enabled,
          ...iconOf(entry.symbol),
          // Shown next to the item; the global shortcut itself is registered elsewhere.
          ...(entry.accelerator && { accelerator: entry.accelerator, registerAccelerator: false }),
          click: () => onSelect(entry)
        }
    }
  })
}
