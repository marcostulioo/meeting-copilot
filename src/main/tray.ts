import { Menu, nativeImage, Tray, type MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'
import type { TrayAction, TrayMenuEntry, TrayView } from '../recorder/tray-view'

/** Drawn by scripts/make-tray-icons.mts; the @2x files are picked up on Retina screens. */
const ICONS_DIR = join(__dirname, '../../resources/tray')
const iconFiles: Record<TrayView['icon'], string> = {
  // The "Template" suffix makes it a template image: macOS tints it for light and dark menu bars.
  idle: 'idleTemplate.png',
  recording: 'recording.png'
}

/**
 * The menu bar icon. Shows whatever TrayView it is given; what it shows is decided in
 * src/recorder/tray-view.ts, and `onAction` maps menu items to calls.
 */
export function createTray(onAction: (action: TrayAction) => void): { show(view: TrayView): void } {
  const icons = {
    idle: nativeImage.createFromPath(join(ICONS_DIR, iconFiles.idle)),
    recording: nativeImage.createFromPath(join(ICONS_DIR, iconFiles.recording))
  }
  const tray = new Tray(icons.idle)
  let lastMenu = ''

  const toItem = (entry: TrayMenuEntry): MenuItemConstructorOptions => {
    switch (entry.type) {
      case 'separator':
        return { type: 'separator' }
      case 'info':
        return { label: entry.label, enabled: false }
      case 'action':
        return {
          label: entry.label,
          enabled: entry.enabled,
          // Shown next to the item; the global shortcut itself is registered elsewhere.
          ...(entry.accelerator && { accelerator: entry.accelerator, registerAccelerator: false }),
          click: () => onAction(entry.action)
        }
    }
  }

  return {
    show(view) {
      tray.setImage(icons[view.icon])
      tray.setTitle(view.title, { fontType: 'monospacedDigit' })
      tray.setToolTip(view.tooltip)
      // Rebuilding the menu every second would close it under the User's pointer on some
      // macOS versions; only rebuild when it changed.
      const menu = JSON.stringify(view.menu)
      if (menu !== lastMenu) {
        lastMenu = menu
        tray.setContextMenu(Menu.buildFromTemplate(view.menu.map(toItem)))
      }
    }
  }
}
