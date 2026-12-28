import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The renderer's stylesheets, read as the bundle ships them. */
export const rendererCss = (file: string): string =>
  readFileSync(join(__dirname, '../../src/renderer/src', file), 'utf8')

export type Mode = 'light' | 'dark'

/** The custom properties declared directly in a CSS block's body (nested blocks skipped). */
function declarations(body: string): Map<string, string> {
  const tokens = new Map<string, string>()
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(match[1], match[2].trim())
  }
  return tokens
}

/** The body of the first `selector { … }` block found after `from`, braces balanced. */
function blockBody(css: string, selector: RegExp, from = 0): { body: string; end: number } {
  const found = selector.exec(css.slice(from))
  if (!found) throw new Error(`no block matching ${selector}`)
  const open = from + found.index + found[0].length - 1
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}' && --depth === 0) return { body: css.slice(open + 1, i), end: i }
  }
  throw new Error(`unbalanced block ${selector}`)
}

/**
 * The design tokens of `tokens.css` per appearance: the first top-level `:root` block is the
 * light set, and the `:root` inside `@media (prefers-color-scheme: dark)` overrides it in dark.
 */
export function designTokens(): Record<Mode, Map<string, string>> {
  const css = rendererCss('tokens.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const light = declarations(blockBody(css, /^:root\s*\{/m).body)
  const media = blockBody(css, /@media \(prefers-color-scheme: dark\)\s*\{/)
  const darkOverrides = declarations(blockBody(media.body, /:root\s*\{/).body)
  return { light, dark: new Map([...light, ...darkOverrides]) }
}

type Rgba = [number, number, number, number]

/** `#rgb`, `#rrggbb`, `#rrggbbaa` or `rgb(r g b / a)` as 0–255 channels and an alpha. */
export function parseColour(value: string): Rgba {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)
  if (hex) {
    const digits =
      hex[1].length === 3
        ? [...hex[1]].map((d) => d + d).join('') + 'ff'
        : hex[1].padEnd(8, 'f').slice(0, 8)
    const [r, g, b, a] = [0, 2, 4, 6].map((i) => parseInt(digits.slice(i, i + 2), 16))
    return [r, g, b, a / 255]
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+%?))?\s*\)$/.exec(value)
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : parseFloat(rgb[4]) / (rgb[4].endsWith('%') ? 100 : 1)
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), alpha]
  }
  throw new Error(`not a colour: ${value}`)
}

/** `foreground` painted over an opaque `background`. */
function over(foreground: Rgba, background: Rgba): Rgba {
  const a = foreground[3]
  return [0, 1, 2].map((i) => foreground[i] * a + background[i] * (1 - a)).concat(1) as Rgba
}

function luminance([r, g, b]: Rgba): number {
  const linear = (c: number): number => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** A translucent `foreground` flattened over an opaque `background`, as `#rrggbb`. */
export function flatten(foreground: string, background: string): string {
  const hex = (n: number): string => Math.round(n).toString(16).padStart(2, '0')
  const [r, g, b] = over(parseColour(foreground), parseColour(background))
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/** The WCAG 2 contrast ratio of a (possibly translucent) colour over an opaque background. */
export function contrast(foreground: string, background: string): number {
  const bg = parseColour(background)
  const fg = over(parseColour(foreground), bg)
  const [light, dark] = [luminance(fg), luminance(bg)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}
