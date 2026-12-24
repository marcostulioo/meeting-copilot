// Draws the app icon into build/icon.png (1024×1024), with no image tooling: a rounded square on
// macOS's icon grid with a blue gradient, a white waveform and a red recording dot, rasterized
// with 4×4 supersampling. electron-builder turns it into the .icns of the packaged app.
// Run with `node scripts/make-app-icon.mts` after changing the drawing; the PNG is committed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { png } from './png.mts'

type Rgba = [number, number, number, number]

const SIZE = 1024
const SUPERSAMPLING = 4
// macOS icon grid: the shape is 824 px wide, centered, with a ~185 px corner radius.
const INSET = 100
const RADIUS = 185

function inRoundedSquare(x: number, y: number): boolean {
  const min = INSET
  const max = SIZE - INSET
  if (x < min || x > max || y < min || y > max) return false
  const cx = Math.min(Math.max(x, min + RADIUS), max - RADIUS)
  const cy = Math.min(Math.max(y, min + RADIUS), max - RADIUS)
  return Math.hypot(x - cx, y - cy) <= RADIUS
}

/** A vertical bar with round ends, centered on (cx, 540). */
function inBar(x: number, y: number, cx: number, height: number): boolean {
  const halfWidth = 30
  const top = 540 - height / 2 + halfWidth
  const bottom = 540 + height / 2 - halfWidth
  const nearestY = Math.min(Math.max(y, top), bottom)
  return Math.hypot(x - cx, y - nearestY) <= halfWidth
}

const BARS: [number, number][] = [
  [300, 200],
  [406, 380],
  [512, 520],
  [618, 330],
  [724, 220]
]

function colorAt(x: number, y: number): Rgba {
  if (Math.hypot(x - 742, y - 296) <= 62) return [255, 59, 48, 255]
  if (BARS.some(([cx, height]) => inBar(x, y, cx, height))) return [255, 255, 255, 255]
  if (inRoundedSquare(x, y)) {
    const t = (y - INSET) / (SIZE - 2 * INSET)
    const mix = (a: number, b: number): number => Math.round(a + (b - a) * t)
    return [mix(88, 36), mix(118, 52), mix(245, 168), 255]
  }
  return [0, 0, 0, 0]
}

const rgba = Buffer.alloc(SIZE * SIZE * 4)
for (let py = 0; py < SIZE; py++) {
  for (let px = 0; px < SIZE; px++) {
    const sum = [0, 0, 0, 0]
    for (let sy = 0; sy < SUPERSAMPLING; sy++) {
      for (let sx = 0; sx < SUPERSAMPLING; sx++) {
        const [r, g, b, a] = colorAt(
          px + (sx + 0.5) / SUPERSAMPLING,
          py + (sy + 0.5) / SUPERSAMPLING
        )
        // Premultiplied, so transparent samples don't darken the edges.
        sum[0] += (r * a) / 255
        sum[1] += (g * a) / 255
        sum[2] += (b * a) / 255
        sum[3] += a
      }
    }
    const samples = SUPERSAMPLING ** 2
    const alpha = sum[3] / samples
    const unpremultiply = (channel: number): number =>
      alpha === 0 ? 0 : Math.round(((channel / samples) * 255) / alpha)
    rgba.set(
      [unpremultiply(sum[0]), unpremultiply(sum[1]), unpremultiply(sum[2]), Math.round(alpha)],
      (py * SIZE + px) * 4
    )
  }
}

const out = join(import.meta.dirname, '..', 'build')
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'icon.png'), png(SIZE, rgba))
console.log(`Wrote the app icon to ${join(out, 'icon.png')}`)
