import { Menu, nativeImage, Tray } from 'electron'
import { join } from 'node:path'
import { trayMenuTemplate } from '../recorder/tray-menu'
import type { TrayActionEntry, TrayMenuEntry, TrayView } from '../recorder/tray-view'
import { menuSymbol } from './menu-symbols'

/** Drawn by scripts/logo.mts (`npm run make:logo`); the @2x files are picked up on Retina screens. */
const ICONS_DIR = join(__dirname, '../../resources/tray')
const iconFiles: Record<TrayView['icon'], string> = {
  // The "Template" suffix makes it a template image: macOS tints it for light and dark menu bars.
  idle: 'idleTemplate.png',
  recording: 'recording.png'
}

/**
 * The menu bar icon. Shows whatever TrayView it is given; what it shows is decided in
 * src/recorder/tray-view.ts, the menu template in src/recorder/tray-menu.ts, and `onSelect`
 * maps the clicked item to a call.
 */
export function createTray(onSelect: (entry: TrayActionEntry) => void): {
  show(view: TrayView): void
} {
  const icons = {
    idle: nativeImage.createFromPath(join(ICONS_DIR, iconFiles.idle)),
    recording: nativeImage.createFromPath(join(ICONS_DIR, iconFiles.recording))
  }
  const tray = new Tray(icons.idle)
  let lastMenu = ''
  let menuOpen = false
  // A menu that changed while the User had it open, set once it closes.
  let waiting: TrayMenuEntry[] | null = null

  function setMenu(entries: TrayMenuEntry[]): void {
    const menu = Menu.buildFromTemplate(trayMenuTemplate(entries, { symbol: menuSymbol, onSelect }))
    menu.on('menu-will-show', () => {
      menuOpen = true
    })
    menu.on('menu-will-close', () => {
      menuOpen = false
      if (!waiting) return
      const next = waiting
      waiting = null
      // After the click that closed it (if any) has reached its item.
      setTimeout(() => setMenu(next), 0)
    })
    tray.setContextMenu(menu)
  }

  return {
    show(view) {
      tray.setImage(icons[view.icon])
      tray.setTitle(view.title, { fontType: 'monospacedDigit' })
      tray.setToolTip(view.tooltip)
      // Rebuilding the menu under the User's pointer would close it on some macOS versions: only
      // rebuild when it changed (about once a minute while recording), and never while it is open.
      const menu = JSON.stringify(view.menu)
      if (menu === lastMenu) return
      lastMenu = menu
      if (menuOpen) waiting = view.menu
      else setMenu(view.menu)
    }
  }
}
