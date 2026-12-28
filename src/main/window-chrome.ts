import type { BrowserWindowConstructorOptions } from 'electron'

/** The windows the renderer bundle draws, each with its own chrome. */
export type WindowKind = 'history' | 'settings' | 'setup' | 'live'

/** The system appearance a window opens in (from `nativeTheme`). */
export interface Appearance {
  dark: boolean
  /** Accessibility › Display › Reduce transparency. */
  reduceTransparency: boolean
  /** Accessibility › Display › Increase contrast. */
  increaseContrast: boolean
}

/**
 * Height of the toolbar row each page draws at its top, under the hidden title bar: the unified
 * toolbar of a standard window, and the compact header of the floating window. The renderer's
 * `--toolbar-height` and `--toolbar-height-compact` tokens must match.
 */
export const TOOLBAR_HEIGHT = { unified: 52, compact: 40 } as const

/** macOS draws the window buttons 14 pt tall. */
const WINDOW_BUTTONS_HEIGHT = 14

/**
 * The opaque window colour, as `--window-background` in the renderer's `tokens.css` (a test
 * keeps them equal). It shows before the page paints, and wherever no material is used.
 */
const WINDOW_BACKGROUND = { light: '#ececec', dark: '#2b2b2b' } as const

/** Fully transparent, so the native material behind the page shows through. */
const TRANSPARENT = '#00000000'

export type WindowChrome = Pick<
  BrowserWindowConstructorOptions,
  'titleBarStyle' | 'trafficLightPosition' | 'vibrancy' | 'visualEffectState' | 'backgroundColor'
>

/** The window buttons centred vertically in a toolbar row, as far from the left edge as from the top. */
function windowButtonsIn(toolbarHeight: number): Electron.Point {
  const inset = (toolbarHeight - WINDOW_BUTTONS_HEIGHT) / 2
  return { x: inset, y: inset }
}

/**
 * The chrome of each window: a hidden title bar whose window buttons sit inside the page's
 * toolbar row, the native material where the plan puts glass (the history sidebar and the
 * floating window), and an opaque window colour everywhere else. Under Reduce transparency or
 * Increase contrast no material is used; the stylesheet turns opaque in the same cases, also when
 * the setting changes while the window is open.
 */
export function windowChrome(kind: WindowKind, appearance: Appearance): WindowChrome {
  const opaque = WINDOW_BACKGROUND[appearance.dark ? 'dark' : 'light']
  const noMaterial = appearance.reduceTransparency || appearance.increaseContrast
  const chrome: WindowChrome = {
    titleBarStyle: 'hidden',
    trafficLightPosition: windowButtonsIn(
      kind === 'live' ? TOOLBAR_HEIGHT.compact : TOOLBAR_HEIGHT.unified
    ),
    backgroundColor: opaque
  }
  if (noMaterial) return chrome

  switch (kind) {
    case 'history':
      // The sidebar shows the material; the page paints the content pane opaque.
      return { ...chrome, vibrancy: 'sidebar', backgroundColor: TRANSPARENT }
    case 'live':
      // The window opens with showInactive() and never takes focus: without `active` the
      // material would always show its dimmed, inactive look.
      return {
        ...chrome,
        vibrancy: 'hud',
        visualEffectState: 'active',
        backgroundColor: TRANSPARENT
      }
    case 'settings':
    case 'setup':
      return chrome
  }
}
