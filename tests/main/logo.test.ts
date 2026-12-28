import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ACCENT,
  capsuleDistance,
  drawAppIcon,
  drawTrayIcon,
  inMark,
  inRecordingDot,
  logoSvg,
  mark,
  MARK_GRID,
  RECORDING_GRAY,
  RECORDING_RED
} from '../../scripts/logo.mts'
import { png } from '../../scripts/png.mts'

const root = join(import.meta.dirname, '..', '..')
const pixels = (rgba: Buffer): number[][] =>
  Array.from({ length: rgba.length / 4 }, (_, i) => [...rgba.subarray(i * 4, i * 4 + 4)])
const pixelAt = (rgba: Buffer, width: number, x: number, y: number): number[] => [
  ...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)
]
/** Width and height from a PNG's IHDR chunk. */
const dimensions = (bytes: Buffer): [number, number] => [
  bytes.readUInt32BE(16),
  bytes.readUInt32BE(20)
]

describe('the logo mark', () => {
  it('stays one unit inside its 18-unit grid, so the menu bar icon is never clipped', () => {
    for (let y = 0.125; y < MARK_GRID; y += 0.25) {
      for (let x = 0.125; x < MARK_GRID; x += 0.25) {
        if (!inMark(x, y)) continue
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(1)
        expect(Math.max(x, y)).toBeLessThanOrEqual(MARK_GRID - 1)
      }
    }
  })

  it('keeps both turns a unit away from the cited moment, so they read apart at 18 px', () => {
    expect(capsuleDistance(mark.moment, mark.turn.x2 + mark.turn.r, mark.turn.y1)).toBe(1)
    expect(capsuleDistance(mark.moment, mark.nextTurn.x1 - mark.nextTurn.r, mark.nextTurn.y1)).toBe(
      1
    )
  })

  it('measures the distance to a bar from its edge, not from its axis', () => {
    const bar = { x1: 2, y1: 5, x2: 6, y2: 5, r: 1 }
    expect(capsuleDistance(bar, 4, 5)).toBe(-1)
    expect(capsuleDistance(bar, 8, 5)).toBe(1)
    expect(capsuleDistance(bar, 4, 7)).toBe(1)
  })
})

describe('the menu bar icons', () => {
  it.each([1, 2])('draws the idle icon at %ix as a black template image', (scale) => {
    const width = MARK_GRID * scale
    const rgba = drawTrayIcon('idle', scale)
    expect(rgba.length).toBe(width ** 2 * 4)
    const drawn = pixels(rgba).filter(([, , , alpha]) => alpha > 0)
    expect(drawn.length).toBeGreaterThan(0)
    expect(drawn.every(([r, g, b]) => r === 0 && g === 0 && b === 0)).toBe(true)
    // The middle of the cited moment is opaque, and the corner of the image is empty.
    expect(pixelAt(rgba, width, 9 * scale, 9 * scale)[3]).toBe(255)
    expect(pixelAt(rgba, width, 0, 0)[3]).toBe(0)
  })

  it('draws the recording icon as the mark in gray with a small red dot beside it', () => {
    const rgba = drawTrayIcon('recording', 2)
    const colours = new Set(
      pixels(rgba)
        .filter(([, , , alpha]) => alpha === 255)
        .map(([r, g, b]) => [r, g, b].join())
    )
    expect(colours).toEqual(new Set([RECORDING_GRAY.join(), RECORDING_RED.join()]))
    // The cited moment stays where it is in the idle icon; the dot sits in the empty corner.
    expect(pixelAt(rgba, 36, 18, 18)).toEqual([...RECORDING_GRAY, 255])
    expect(pixelAt(rgba, 36, 28, 12)).toEqual([...RECORDING_RED, 255])
    expect(pixelAt(drawTrayIcon('idle', 2), 36, 28, 12)[3]).toBe(0)
  })

  it('keeps the recording dot inside the grid and a unit away from the mark', () => {
    for (let y = 0.125; y < MARK_GRID; y += 0.25) {
      for (let x = 0.125; x < MARK_GRID; x += 0.25) {
        if (!inRecordingDot(x, y)) continue
        expect(Math.max(x, y)).toBeLessThanOrEqual(MARK_GRID - 1)
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(1)
        for (const bar of Object.values(mark)) {
          expect(capsuleDistance(bar, x, y)).toBeGreaterThanOrEqual(1)
        }
      }
    }
  })
})

describe('the app icon', () => {
  const size = 128
  const rgba = drawAppIcon(size, 2)
  const at = (x: number, y: number): number[] => pixelAt(rgba, size, x, y)

  it('leaves the corners of the canvas empty, as the macOS icon grid asks', () => {
    expect(at(0, 0)[3]).toBe(0)
    expect(at(size - 1, 0)[3]).toBe(0)
  })

  it('draws the mark in white on an opaque tile in the purple accent', () => {
    expect(at(64, 64)).toEqual([255, 255, 255, 255])
    // The middle row of the tile is where the gradient passes through the accent itself.
    const [r, g, b, alpha] = at(30, 64)
    expect(alpha).toBe(255)
    expect(Math.abs(r - ACCENT[0])).toBeLessThanOrEqual(2)
    expect(Math.abs(g - ACCENT[1])).toBeLessThanOrEqual(2)
    expect(Math.abs(b - ACCENT[2])).toBeLessThanOrEqual(2)
  })
})

describe('the committed logo files', () => {
  it.each([
    ['build/icon.png', 1024],
    ['resources/tray/idleTemplate.png', 18],
    ['resources/tray/idleTemplate@2x.png', 36],
    ['resources/tray/recording.png', 18],
    ['resources/tray/recording@2x.png', 36]
  ])('%s is %i pixels wide and square', (file, width) => {
    expect(dimensions(readFileSync(join(root, file)))).toEqual([width, width])
  })

  it('the README logo is what make:logo writes', () => {
    expect(readFileSync(join(root, 'docs/images/logo.svg'), 'utf8')).toBe(logoSvg())
  })

  it('encodes a PNG that is taller than wide', () => {
    expect(dimensions(png(2, Buffer.alloc(2 * 3 * 4), 3))).toEqual([2, 3])
  })
})
