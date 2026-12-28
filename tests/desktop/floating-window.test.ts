import { describe, expect, it, vi } from 'vitest'
import {
  EDGE_MARGIN,
  expandedPillFrame,
  FLOATING_SIZE,
  floatingLayoutChange,
  floatingWindowRules,
  fullFrame,
  openingFloatingWindow,
  pillFrame,
  TOOLBAR_HEIGHT,
  type FloatingWindowState,
  type Frame
} from '../../src/desktop/window-chrome'
import { designTokens } from '../main/tokens'

/** A 1440×900 screen's work area under a 25 pt menu bar, Dock hidden. */
const screen: Frame = { x: 0, y: 25, width: 1440, height: 875 }
/** A second screen to the left of it. */
const left: Frame = { x: -1920, y: 0, width: 1920, height: 1080 }

describe('the floating window as a pill', () => {
  it('is one compact toolbar row tall, as the page draws it', () => {
    expect(FLOATING_SIZE.pill.height).toBe(TOOLBAR_HEIGHT.compact)
    expect(designTokens().light.get('--toolbar-height-compact')).toBe(`${TOOLBAR_HEIGHT.compact}px`)
  })

  it('docks at the right edge of the screen, at the height the window was', () => {
    const full: Frame = { x: 500, y: 300, width: 380, height: 420 }

    expect(pillFrame(full, screen)).toEqual({
      x: 1440 - FLOATING_SIZE.pill.width - EDGE_MARGIN,
      y: 300,
      ...FLOATING_SIZE.pill
    })
  })

  it('stays clear of the menu bar and the bottom of the screen', () => {
    expect(pillFrame({ x: 0, y: 0, width: 380, height: 420 }, screen).y).toBe(25 + EDGE_MARGIN)
    expect(pillFrame({ x: 0, y: 2000, width: 380, height: 420 }, screen).y).toBe(
      900 - FLOATING_SIZE.pill.height - EDGE_MARGIN
    )
  })

  it('docks on the screen the window is on, also one left of the main screen', () => {
    const pill = pillFrame({ x: -1000, y: 100, width: 380, height: 420 }, left)

    expect(pill.x + pill.width).toBe(-EDGE_MARGIN)
  })

  it('grows downwards to show the notes on hover, and upwards near the bottom of the screen', () => {
    const pill = pillFrame({ x: 0, y: 300, width: 380, height: 420 }, screen)
    expect(expandedPillFrame(pill, screen)).toEqual({
      ...pill,
      height: FLOATING_SIZE.pillExpanded.height
    })

    const low = { ...pill, y: 900 - pill.height - EDGE_MARGIN }
    const grown = expandedPillFrame(low, screen)
    expect(grown.y + grown.height).toBe(900)
    expect(grown.x).toBe(low.x)
  })

  it('turns back into the full window with its top right corner where the pill is', () => {
    const pill = pillFrame({ x: 0, y: 300, width: 380, height: 420 }, screen)

    expect(fullFrame(pill, screen)).toEqual({
      x: pill.x + pill.width - 380,
      y: 300,
      width: 380,
      height: 420
    })
    expect(fullFrame(pill, screen, { width: 500, height: 600 })).toMatchObject({
      x: pill.x + pill.width - 500,
      width: 500,
      height: 600
    })
  })

  it('keeps the full window inside the screen when the pill sits low', () => {
    const pill = { x: 1000, y: 850, ...FLOATING_SIZE.pill }

    expect(fullFrame(pill, screen).y).toBe(900 - 420)
  })

  it('has a fixed size and no window buttons; the full window resizes and shows them', () => {
    expect(floatingWindowRules('pill')).toEqual({
      resizable: false,
      windowButtonsVisible: false,
      minimumSize: FLOATING_SIZE.pill
    })
    expect(floatingWindowRules('pill-expanded').windowButtonsVisible).toBe(false)
    expect(floatingWindowRules('full')).toEqual({
      resizable: true,
      windowButtonsVisible: true,
      minimumSize: FLOATING_SIZE.fullMinimum
    })
  })
})

describe('the floating window changing layout', () => {
  const full: Frame = { x: 500, y: 300, width: 500, height: 600 }

  it('opens full at its default size, without asking where the pointer is', () => {
    const workArea = vi.fn(() => screen)

    expect(openingFloatingWindow('full', workArea)).toEqual({
      state: { layout: 'full' },
      frame: FLOATING_SIZE.full
    })
    expect(workArea).not.toHaveBeenCalled()
  })

  it('opens as the pill docked at the top right of the screen under the pointer', () => {
    const { state, frame } = openingFloatingWindow('pill', () => screen)

    expect(frame).toEqual({
      x: 1440 - FLOATING_SIZE.pill.width - EDGE_MARGIN,
      y: 25 + EDGE_MARGIN,
      ...FLOATING_SIZE.pill
    })
    expect(state).toEqual({ layout: 'pill', pillAt: frame })
  })

  it('docks the full window as the pill, remembering its size for the way back', () => {
    const change = floatingLayoutChange({ layout: 'full' }, 'pill', full, screen)

    expect(change?.frame).toEqual(pillFrame(full, screen))
    expect(change?.state).toEqual({
      layout: 'pill',
      pillAt: pillFrame(full, screen),
      fullSize: { width: 500, height: 600 }
    })
  })

  it('turns the pill back into the full window at the size it had, by the pill', () => {
    const pill = floatingLayoutChange({ layout: 'full' }, 'pill', full, screen)!

    const back = floatingLayoutChange(pill.state, 'full', pill.frame, screen)

    expect(back?.frame).toEqual(fullFrame(pill.frame, screen, { width: 500, height: 600 }))
    expect(back?.state.layout).toBe('full')
  })

  it('a pill the User moved comes back as the full window by where it is now', () => {
    const pill = floatingLayoutChange({ layout: 'full' }, 'pill', full, screen)!
    const moved = { ...pill.frame, y: 600 }

    expect(floatingLayoutChange(pill.state, 'full', moved, screen)?.frame).toEqual(
      fullFrame(moved, screen, { width: 500, height: 600 })
    )
  })

  it('expands the pill to show the notes and collapses it back where it was', () => {
    const pill = floatingLayoutChange({ layout: 'full' }, 'pill', full, screen)!

    const expanded = floatingLayoutChange(pill.state, 'pill-expanded', pill.frame, screen)!
    expect(expanded.frame).toEqual(expandedPillFrame(pill.frame, screen))
    expect(expanded.state).toMatchObject({
      layout: 'pill-expanded',
      pillAt: pill.frame,
      expandedAt: expanded.frame
    })

    const collapsed = floatingLayoutChange(expanded.state, 'pill', expanded.frame, screen)!
    expect(collapsed.frame).toEqual(pill.frame)
    expect(collapsed.state.layout).toBe('pill')
  })

  it('an expanded pill the User moved collapses, or turns full, where they left it', () => {
    const pill = floatingLayoutChange({ layout: 'full' }, 'pill', full, screen)!
    const expanded = floatingLayoutChange(pill.state, 'pill-expanded', pill.frame, screen)!
    const dragged = { ...expanded.frame, x: 900, y: 500 }

    expect(floatingLayoutChange(expanded.state, 'pill', dragged, screen)?.frame).toEqual({
      ...dragged,
      height: FLOATING_SIZE.pill.height
    })
    expect(floatingLayoutChange(expanded.state, 'full', dragged, screen)?.frame).toEqual(
      fullFrame({ ...dragged, height: FLOATING_SIZE.pill.height }, screen, {
        width: 500,
        height: 600
      })
    )
  })

  it('an expanded pill that was not moved turns full by the collapsed pill', () => {
    const pill = floatingLayoutChange({ layout: 'full' }, 'pill', full, screen)!
    const expanded = floatingLayoutChange(pill.state, 'pill-expanded', pill.frame, screen)!

    expect(floatingLayoutChange(expanded.state, 'full', expanded.frame, screen)?.frame).toEqual(
      fullFrame(pill.frame, screen, { width: 500, height: 600 })
    )
  })

  it('changes nothing for the layout it is in, or to expand the full window', () => {
    const pill: FloatingWindowState = { layout: 'pill', pillAt: pillFrame(full, screen) }

    expect(floatingLayoutChange({ layout: 'full' }, 'full', full, screen)).toBeNull()
    expect(floatingLayoutChange(pill, 'pill', pill.pillAt!, screen)).toBeNull()
    expect(floatingLayoutChange({ layout: 'full' }, 'pill-expanded', full, screen)).toBeNull()
  })
})
