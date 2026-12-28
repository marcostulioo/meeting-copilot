// The Meeting Copilot logo, drawn from one geometry with no image tooling. The mark is three bars:
// one Speaker's turn, the moment that gets cited, and the next Speaker's turn. It is the Meeting
// ribbon (turns laid out in time, with a tick where a claim takes its evidence) cut down to three
// shapes. The app icon, the menu bar icons and the README logo are all rendered from `mark`
// below, so they can't drift apart.
// `npm run make:logo` regenerates every file; the outputs are committed.

/** Red, green and blue from 0 to 255, alpha from 0 to 1. */
export type Color = [number, number, number, number]
/** What a layer paints at a point, or null where it paints nothing. */
export type Layer = (x: number, y: number) => Color | null

/** A bar with round ends, from (x1, y1) to (x2, y2); `r` is half of its thickness. */
export interface Capsule {
  x1: number
  y1: number
  x2: number
  y2: number
  r: number
}

/** The mark is drawn on an 18-unit grid: one unit is one point of the menu bar icon. */
export const MARK_GRID = 18

/** Half of the thickness of every bar: they are all 3 units thick. */
const R = 1.5

/**
 * The first turn ends, the moment is marked, the next turn starts on the other lane. The bars sit
 * one unit apart and every straight edge falls on a whole pixel at 2x.
 */
export const mark = {
  turn: { x1: 1 + R, y1: 6, x2: 6.5 - R, y2: 6, r: R } as Capsule,
  moment: { x1: 9, y1: 1.5 + R, x2: 9, y2: 16.5 - R, r: R } as Capsule,
  nextTurn: { x1: 11.5 + R, y1: 12, x2: 17 - R, y2: 12, r: R } as Capsule
}

export function capsuleDistance(c: Capsule, x: number, y: number): number {
  const dx = c.x2 - c.x1
  const dy = c.y2 - c.y1
  const length = dx * dx + dy * dy
  const t =
    length === 0 ? 0 : Math.min(1, Math.max(0, ((x - c.x1) * dx + (y - c.y1) * dy) / length))
  return Math.hypot(x - (c.x1 + t * dx), y - (c.y1 + t * dy)) - c.r
}

/** Whether a point of the 18-unit grid is inside the mark. */
export function inMark(x: number, y: number): boolean {
  return Object.values(mark).some((bar) => capsuleDistance(bar, x, y) <= 0)
}

/**
 * Paints the layers bottom to top into RGBA bytes, averaging `supersampling`² samples per pixel
 * (premultiplied, so transparent samples don't darken the edges).
 */
export function rasterize(
  width: number,
  height: number,
  layers: Layer[],
  supersampling: number
): Buffer {
  const rgba = Buffer.alloc(width * height * 4)
  const samples = supersampling ** 2
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let red = 0
      let green = 0
      let blue = 0
      let alpha = 0
      for (let sy = 0; sy < supersampling; sy++) {
        for (let sx = 0; sx < supersampling; sx++) {
          const x = px + (sx + 0.5) / supersampling
          const y = py + (sy + 0.5) / supersampling
          let r = 0
          let g = 0
          let b = 0
          let a = 0
          for (const layer of layers) {
            const color = layer(x, y)
            if (!color || color[3] <= 0) continue
            const over = color[3]
            r = (color[0] / 255) * over + r * (1 - over)
            g = (color[1] / 255) * over + g * (1 - over)
            b = (color[2] / 255) * over + b * (1 - over)
            a = over + a * (1 - over)
          }
          red += r
          green += g
          blue += b
          alpha += a
        }
      }
      if (alpha === 0) continue
      rgba.set(
        [
          Math.round((red / alpha) * 255),
          Math.round((green / alpha) * 255),
          Math.round((blue / alpha) * 255),
          Math.round((alpha / samples) * 255)
        ],
        (py * width + px) * 4
      )
    }
  }
  return rgba
}

// ── App icon ────────────────────────────────────────────────────────────────────────────────

type Rgb = readonly [number, number, number]
/**
 * The tile is the app's accent (`--accent` in tokens.css), lighter at the top and deeper at the
 * bottom; the mark on it is white.
 */
export const ACCENT: Rgb = [0x82, 0x0a, 0xd1]
const ACCENT_LIGHT: Rgb = [0xa2, 0x3c, 0xf0]
const ACCENT_DEEP: Rgb = [0x5f, 0x06, 0x9e]
const mix = (from: Rgb, to: Rgb, t: number): [number, number, number] => [
  from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t,
  from[2] + (to[2] - from[2]) * t
]
/** macOS icon grid on a 1024 canvas: the tile is 824 wide, centered. */
const ICON_CANVAS = 1024
const TILE_HALF = 412
/** A superellipse of this exponent is the usual stand-in for macOS's continuous corners. */
const SQUIRCLE_EXPONENT = 5
/** Where the 18-unit mark sits on the 1024 canvas: 34 px per unit, centered. */
const MARK_SCALE = 34
const MARK_ORIGIN = ICON_CANVAS / 2 - (MARK_GRID / 2) * MARK_SCALE

/** Approximate distance to the icon's tile centered on (cx, cy), negative inside. */
export function tileDistance(x: number, y: number, cx = 512, cy = 512): number {
  const n = SQUIRCLE_EXPONENT
  return (Math.abs(x - cx) ** n + Math.abs(y - cy) ** n) ** (1 / n) - TILE_HALF
}

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** The app icon's layers in 1024-canvas coordinates. */
export function appIconLayers(): Layer[] {
  return [
    // A soft shadow under the tile, inside the canvas like every macOS icon.
    (x, y) => [0, 0, 0, 0.3 * (1 - smoothstep(-22, 26, tileDistance(x, y, 512, 524)))],
    // The tile: the accent in the middle of a top-to-bottom gradient.
    (x, y) => {
      if (tileDistance(x, y) > 0) return null
      const t = (y - 100) / 824
      const colour =
        t < 0.5 ? mix(ACCENT_LIGHT, ACCENT, t * 2) : mix(ACCENT, ACCENT_DEEP, (t - 0.5) * 2)
      return [...colour, 1]
    },
    // A thin light edge along the top, as if lit from above.
    (x, y) => {
      const d = tileDistance(x, y)
      return d <= 0 && d >= -5 ? [255, 255, 255, 0.38 * (1 - smoothstep(100, 480, y))] : null
    },
    // The mark, in white.
    (x, y) =>
      inMark((x - MARK_ORIGIN) / MARK_SCALE, (y - MARK_ORIGIN) / MARK_SCALE)
        ? [255, 255, 255, 1]
        : null
  ]
}

/** The app icon as RGBA bytes, `size` pixels wide. */
export function drawAppIcon(size: number, supersampling = 4): Buffer {
  const k = ICON_CANVAS / size
  const layers = appIconLayers().map<Layer>((layer) => (x, y) => layer(x * k, y * k))
  return rasterize(size, size, layers, supersampling)
}

// ── Menu bar icons ──────────────────────────────────────────────────────────────────────────

/** The system red of the recording state. */
export const RECORDING_RED: [number, number, number] = [255, 59, 48]

/**
 * The mark's colour in the recording icon: the system gray, which reads on a light and on a dark
 * menu bar, because an image with a red dot can't be a template that macOS tints.
 */
export const RECORDING_GRAY: [number, number, number] = [142, 142, 147]

/**
 * The recording dot on the 18-unit grid: a small dot in the empty corner of the mark, at the
 * height of the first turn.
 */
export function inRecordingDot(x: number, y: number): boolean {
  return Math.hypot(x - 14.25, y - mark.turn.y1) <= 2.25
}

/**
 * A menu bar icon as RGBA bytes, 18 points wide at `scale` pixels per point. Idle is the mark in
 * black with alpha (a template image macOS tints). Recording is the same mark in gray with a
 * small red dot beside it.
 */
export function drawTrayIcon(state: 'idle' | 'recording', scale: number): Buffer {
  const width = MARK_GRID * scale
  const markIn =
    (color: [number, number, number]): Layer =>
    (x, y) =>
      inMark(x / scale, y / scale) ? [...color, 1] : null
  const layers: Layer[] =
    state === 'idle'
      ? [markIn([0, 0, 0])]
      : [
          markIn(RECORDING_GRAY),
          (x, y) => (inRecordingDot(x / scale, y / scale) ? [...RECORDING_RED, 1] : null)
        ]
  return rasterize(width, width, layers, 8)
}

// ── README logo ─────────────────────────────────────────────────────────────────────────────

/** One purple that reads on GitHub's light and dark pages alike. */
const LOGO_PURPLE = '#A23BF1'

/** The mark alone, flat, for the top of the README and the docs. */
export function logoSvg(): string {
  const scale = 32
  // The mark's bounding box on the grid: x from 1 to 17, y from 1.5 to 16.5.
  const line = (c: Capsule): string =>
    `<line x1="${(c.x1 - 1) * scale}" y1="${(c.y1 - 1.5) * scale}" x2="${(c.x2 - 1) * scale}" y2="${(c.y2 - 1.5) * scale}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${16 * scale} ${15 * scale}" width="${16 * scale}" height="${15 * scale}">
  <title>Meeting Copilot</title>
  <g stroke="${LOGO_PURPLE}" stroke-width="${2 * R * scale}" stroke-linecap="round">
    ${Object.values(mark).map(line).join('\n    ')}
  </g>
</svg>
`
}
