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
 * toolbar row, and the native material where the plan puts glass: the sidebar of the history,
 * Settings and first-run windows, and the floating window. Under Reduce transparency or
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
    case 'settings':
    case 'setup':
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
  }
}

/** A window's frame on screen, in points (as Electron's `Rectangle`). */
export interface Frame {
  x: number
  y: number
  width: number
  height: number
}

/** The floating window's layouts: full, the pill, and the pill while the pointer is over it. */
export type FloatingLayout = 'full' | 'pill' | 'pill-expanded'

/** Sizes of the floating window in each layout. The pill is one compact toolbar row tall. */
export const FLOATING_SIZE = {
  full: { width: 380, height: 420 },
  fullMinimum: { width: 280, height: 260 },
  pill: { width: 300, height: TOOLBAR_HEIGHT.compact },
  /** The pill's row with the User Notes field slid out under it. */
  pillExpanded: { height: 168 }
} as const

/** How far the docked pill stays from the screen's edges. */
export const EDGE_MARGIN = 8

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max))

/** The frame moved, not resized, so all of it is inside the screen's work area. */
function inside(frame: Frame, workArea: Frame): Frame {
  return {
    ...frame,
    x: clamp(frame.x, workArea.x, workArea.x + workArea.width - frame.width),
    y: clamp(frame.y, workArea.y, workArea.y + workArea.height - frame.height)
  }
}

/**
 * The pill the floating window turns into: docked at the right edge of the screen it is on,
 * at the height the window was (kept clear of the menu bar and the Dock).
 */
export function pillFrame(from: Frame, workArea: Frame): Frame {
  const { width, height } = FLOATING_SIZE.pill
  return {
    x: workArea.x + workArea.width - width - EDGE_MARGIN,
    y: clamp(from.y, workArea.y + EDGE_MARGIN, workArea.y + workArea.height - height - EDGE_MARGIN),
    width,
    height
  }
}

/** The pill grown downwards to show the User Notes field, moved up if it would leave the screen. */
export function expandedPillFrame(pill: Frame, workArea: Frame): Frame {
  return inside({ ...pill, height: FLOATING_SIZE.pillExpanded.height }, workArea)
}

/**
 * The full window the pill turns back into: `size` (the full window's last size, the default
 * one at first) with its top right corner where the pill's is, so it stays by the edge.
 */
export function fullFrame(
  pill: Frame,
  workArea: Frame,
  size: { width: number; height: number } = FLOATING_SIZE.full
): Frame {
  const frame = { x: pill.x + pill.width - size.width, y: pill.y, ...size }
  return inside(frame, workArea)
}

/**
 * What the floating window allows in each layout: the full window resizes and shows its window
 * buttons; the pill has a fixed size and no window buttons (there is no room for them).
 */
export function floatingWindowRules(layout: FloatingLayout): {
  resizable: boolean
  windowButtonsVisible: boolean
  minimumSize: { width: number; height: number }
} {
  if (layout === 'full') {
    return { resizable: true, windowButtonsVisible: true, minimumSize: FLOATING_SIZE.fullMinimum }
  }
  return { resizable: false, windowButtonsVisible: false, minimumSize: FLOATING_SIZE.pill }
}

/** What the floating window remembers from one layout to the next. */
export interface FloatingWindowState {
  layout: FloatingLayout
  /** Where the pill is (its collapsed frame), set while in the pill. */
  pillAt?: Frame
  /** The frame the expanded pill was given, to tell whether the User moved it meanwhile. */
  expandedAt?: Frame
  /** The full window's size when it last turned into the pill. */
  fullSize?: { width: number; height: number }
}

/**
 * The floating window opening in `mode`: the full window at its default size (where macOS puts
 * it), or the pill docked on the screen of `workArea` (asked only then: where the pointer is).
 */
export function openingFloatingWindow(
  mode: Exclude<FloatingLayout, 'pill-expanded'>,
  workArea: () => Frame
): { state: FloatingWindowState; frame: Partial<Frame> } {
  if (mode === 'full') return { state: { layout: 'full' }, frame: FLOATING_SIZE.full }
  const area = workArea()
  const pillAt = pillFrame({ ...area, height: 0 }, area)
  return { state: { layout: 'pill', pillAt }, frame: pillAt }
}

/**
 * The open floating window turning into `layout` from `current` (its frame now) on the screen of
 * `workArea`: the pill docks at the right edge of that screen; the expanded pill grows to show
 * the User Notes field; the full window comes back with its top right corner where the pill
 * was, at the size it had. A pill the User moved while expanded collapses where they left it.
 * Null when nothing changes: the same layout, or expanding a full window.
 */
export function floatingLayoutChange(
  state: FloatingWindowState,
  layout: FloatingLayout,
  current: Frame,
  workArea: Frame
): { state: FloatingWindowState; frame: Frame } | null {
  if (layout === state.layout) return null
  if (state.layout === 'full' && layout === 'pill-expanded') return null
  const expanded = state.layout === 'pill-expanded'
  const moved =
    expanded &&
    state.expandedAt !== undefined &&
    (current.x !== state.expandedAt.x || current.y !== state.expandedAt.y)
  // Where the collapsed pill is: where the User left it, even if they moved it while expanded.
  const pill = moved
    ? { ...current, height: FLOATING_SIZE.pill.height }
    : expanded
      ? state.pillAt!
      : { ...current }

  if (layout === 'full') {
    return { state: { ...state, layout }, frame: fullFrame(pill, workArea, state.fullSize) }
  }
  if (state.layout === 'full') {
    const pillAt = pillFrame(current, workArea)
    const fullSize = { width: current.width, height: current.height }
    return { state: { ...state, layout, pillAt, fullSize }, frame: pillAt }
  }
  if (layout === 'pill-expanded') {
    const expandedAt = expandedPillFrame(pill, workArea)
    return { state: { ...state, layout, pillAt: pill, expandedAt }, frame: expandedAt }
  }
  return { state: { ...state, layout, pillAt: pill }, frame: pill }
}
