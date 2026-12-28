import { useEffect, useRef, useState } from 'react'
import { fitPanes, PANES, resizePane, type PaneWidths } from './pane-widths'

/** Where the history window keeps the pane widths the User chose, on this Mac. */
const STORAGE_KEY = 'meeting-copilot.history.panes'

const INITIAL: PaneWidths = { sidebar: PANES.sidebar.initial, list: PANES.list.initial }

function storedWidths(): PaneWidths {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (
      typeof stored === 'object' &&
      stored !== null &&
      'sidebar' in stored &&
      'list' in stored &&
      typeof stored.sidebar === 'number' &&
      typeof stored.list === 'number'
    ) {
      return { sidebar: stored.sidebar, list: stored.list }
    }
  } catch {
    // Unreadable: the first widths.
  }
  return INITIAL
}

/**
 * The history's pane widths: the ones the User last chose (kept across launches), fitted to the
 * window as it is resized, and a way to resize one pane and to save the result.
 */
export function usePaneWidths(): {
  widths: PaneWidths
  /** The widest each pane can be now, leaving the detail its minimum. */
  max: PaneWidths
  resize(pane: keyof PaneWidths, width: number): void
  save(): void
} {
  const [asked, setAsked] = useState(storedWidths)
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth)
  const latest = useRef(asked)

  useEffect(() => {
    const update = (): void => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  const widths = fitPanes(asked, windowWidth)
  const room = windowWidth - PANES.detailMin
  return {
    widths,
    max: {
      sidebar: Math.max(PANES.sidebar.min, Math.min(PANES.sidebar.max, room - widths.list)),
      list: Math.max(PANES.list.min, Math.min(PANES.list.max, room - widths.sidebar))
    },
    resize(pane, width) {
      latest.current = resizePane(widths, pane, width, windowWidth)
      setAsked(latest.current)
    },
    save() {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(latest.current))
    }
  }
}

/** How far an arrow key moves a divider. */
const KEY_STEP = 16

/**
 * The divider at the right edge of a pane: drag it (or focus it and press ← →) to resize the
 * pane; the width is saved when the drag ends.
 */
export function PaneDivider({
  label,
  width,
  min,
  max,
  left,
  onResize,
  onCommit
}: {
  label: string
  width: number
  min: number
  max: number
  /** Where the divider sits from the window's left edge. */
  left: number
  onResize(width: number): void
  onCommit(): void
}): React.JSX.Element {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null)
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className="pane-divider"
      style={{ left }}
      onPointerDown={(event) => {
        event.preventDefault()
        drag.current = { startX: event.clientX, startWidth: width }
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // A synthetic pointer (tests) cannot be captured; moves still arrive here.
        }
      }}
      onPointerMove={(event) => {
        if (drag.current) onResize(drag.current.startWidth + event.clientX - drag.current.startX)
      }}
      onPointerUp={() => {
        if (!drag.current) return
        drag.current = null
        onCommit()
      }}
      onKeyDown={(event) => {
        const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key]
        if (!step) return
        event.preventDefault()
        onResize(width + step)
        onCommit()
      }}
    />
  )
}
