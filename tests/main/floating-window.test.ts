import { describe, expect, it } from 'vitest'
import {
  EDGE_MARGIN,
  expandedPillFrame,
  FLOATING_SIZE,
  floatingWindowRules,
  fullFrame,
  pillFrame,
  TOOLBAR_HEIGHT,
  type Frame
} from '../../src/main/window-chrome'
import { designTokens } from './tokens'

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
