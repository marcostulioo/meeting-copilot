// Draws the menu bar icons into resources/tray/ as PNGs (1x and @2x), with no image tooling:
// shapes are rasterized with 8×8 supersampling and written with a minimal PNG encoder.
// Run with `node scripts/make-tray-icons.mts` after changing a shape; the PNGs are committed.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

type Rgb = [number, number, number]
/** Coverage of a shape at a point, in 16-point icon coordinates (0–16). */
type Shape = (x: number, y: number) => boolean

const SIZE_POINTS = 16
const SUPERSAMPLING = 8
const center = SIZE_POINTS / 2
const distance = (x: number, y: number): number => Math.hypot(x - center, y - center)

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function png(width: number, rgba: Buffer): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(width, 4)
  header.writeUInt8(8, 8) // bit depth
  header.writeUInt8(6, 9) // RGBA
  const rows = Buffer.alloc((width * 4 + 1) * width)
  for (let y = 0; y < width; y++) {
    rows[y * (width * 4 + 1)] = 0 // no filter
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function draw(shape: Shape, [r, g, b]: Rgb, scale: number): Buffer {
  const width = SIZE_POINTS * scale
  const rgba = Buffer.alloc(width * width * 4)
  for (let py = 0; py < width; py++) {
    for (let px = 0; px < width; px++) {
      let covered = 0
      for (let sy = 0; sy < SUPERSAMPLING; sy++) {
        for (let sx = 0; sx < SUPERSAMPLING; sx++) {
          const x = (px + (sx + 0.5) / SUPERSAMPLING) / scale
          const y = (py + (sy + 0.5) / SUPERSAMPLING) / scale
          if (shape(x, y)) covered++
        }
      }
      const offset = (py * width + px) * 4
      rgba.set([r, g, b, Math.round((covered / SUPERSAMPLING ** 2) * 255)], offset)
    }
  }
  return png(width, rgba)
}

// Idle: a record button outline with a dot (black, a template image macOS tints).
const idle: Shape = (x, y) => {
  const d = distance(x, y)
  return (d <= 6.75 && d >= 5.25) || d <= 2.75
}
// Recording: a solid red dot, not a template, so it stays red in light and dark menu bars.
const recording: Shape = (x, y) => distance(x, y) <= 6

const out = join(import.meta.dirname, '..', 'resources', 'tray')
mkdirSync(out, { recursive: true })
for (const [name, shape, color] of [
  ['idleTemplate', idle, [0, 0, 0]],
  ['recording', recording, [255, 59, 48]]
] as [string, Shape, Rgb][]) {
  writeFileSync(join(out, `${name}.png`), draw(shape, color, 1))
  writeFileSync(join(out, `${name}@2x.png`), draw(shape, color, 2))
}
console.log(`Wrote the tray icons to ${out}`)
