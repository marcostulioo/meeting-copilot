// Writes every file of the logo from the geometry in logo.mts, with no image tooling:
//   build/icon.png                      the app icon (electron-builder turns it into the .icns)
//   resources/tray/*.png                the menu bar icons, 1x and @2x
//   docs/images/logo.svg                the mark at the top of the README
// Run with `npm run make:logo` after changing logo.mts; the files are committed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { drawAppIcon, drawTrayIcon, logoSvg, MARK_GRID } from './logo.mts'
import { png } from './png.mts'

const root = join(import.meta.dirname, '..')
const write = (path: string, data: Buffer | string): void => {
  const file = join(root, path)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, data)
  console.log(`Wrote ${path}`)
}

write('build/icon.png', png(1024, drawAppIcon(1024)))
for (const [name, state] of [
  ['idleTemplate', 'idle'],
  ['recording', 'recording']
] as const) {
  write(`resources/tray/${name}.png`, png(MARK_GRID, drawTrayIcon(state, 1)))
  write(`resources/tray/${name}@2x.png`, png(MARK_GRID * 2, drawTrayIcon(state, 2)))
}
write('docs/images/logo.svg', logoSvg())
