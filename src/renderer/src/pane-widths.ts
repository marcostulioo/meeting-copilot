/** The widths of the history's two resizable panes; the detail takes the rest. */
export interface PaneWidths {
  sidebar: number
  list: number
}

/**
 * Each pane's limits and first width. Their minimums plus the detail's add up to the history
 * window's minimum width (windows.ts), so the detail stays readable at any window size.
 */
export const PANES = {
  sidebar: { min: 180, max: 320, initial: 220 },
  list: { min: 240, max: 480, initial: 300 },
  detailMin: 340
} as const

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

/**
 * The widths to draw in a window `windowWidth` wide: the ones asked for, within each pane's
 * limits; when the detail would get narrower than its minimum, the list gives way first, then
 * the sidebar, never below their minimums.
 */
export function fitPanes(asked: PaneWidths, windowWidth: number): PaneWidths {
  let sidebar = clamp(asked.sidebar, PANES.sidebar.min, PANES.sidebar.max)
  let list = clamp(asked.list, PANES.list.min, PANES.list.max)
  const room = windowWidth - PANES.detailMin
  list = Math.max(PANES.list.min, Math.min(list, room - sidebar))
  sidebar = Math.max(PANES.sidebar.min, Math.min(sidebar, room - list))
  return { sidebar, list }
}

/** The widths after the User dragged one pane's divider to `width`; the other pane stays. */
export function resizePane(
  widths: PaneWidths,
  pane: keyof PaneWidths,
  width: number,
  windowWidth: number
): PaneWidths {
  const other = pane === 'sidebar' ? widths.list : widths.sidebar
  const limits = PANES[pane]
  const max = Math.max(limits.min, Math.min(limits.max, windowWidth - PANES.detailMin - other))
  return { ...widths, [pane]: clamp(Math.round(width), limits.min, max) }
}
