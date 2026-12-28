/**
 * Whether this page can show popovers in the top layer (Chromium can; jsdom, used by the tests,
 * hides a `popover` element without being able to show it). Without it, a popover is a plain
 * box positioned under what it belongs to.
 */
export const canPopover = typeof HTMLElement.prototype.showPopover === 'function'

/** Whether the User asked macOS to reduce motion: jumps scroll at once and nothing pulses. */
export const reducedMotion = (): boolean =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
