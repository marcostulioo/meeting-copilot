import { describe, expect, it } from 'vitest'
import { TOOLBAR_HEIGHT, windowChrome, type Appearance } from '../../src/main/window-chrome'
import { designTokens } from './tokens'

const light: Appearance = { dark: false, reduceTransparency: false, increaseContrast: false }
const dark: Appearance = { ...light, dark: true }

/** macOS draws the window buttons 14 pt tall, whatever the window. */
const BUTTON_HEIGHT = 14

const tokens = designTokens()
const windowBackground = {
  light: tokens.light.get('--window-background'),
  dark: tokens.dark.get('--window-background')
}

describe('window chrome', () => {
  it.each(['history', 'settings', 'setup', 'live'] as const)(
    'hides the title bar of the %s window and centres the window buttons in its toolbar row',
    (kind) => {
      const chrome = windowChrome(kind, light)
      expect(chrome.titleBarStyle).toBe('hidden')
      const toolbar = kind === 'live' ? TOOLBAR_HEIGHT.compact : TOOLBAR_HEIGHT.unified
      expect(chrome.trafficLightPosition!.y * 2 + BUTTON_HEIGHT).toBe(toolbar)
      expect(chrome.trafficLightPosition!.x).toBe(chrome.trafficLightPosition!.y)
    }
  )

  it('gives the history window the sidebar material behind a transparent page', () => {
    expect(windowChrome('history', light)).toMatchObject({
      vibrancy: 'sidebar',
      backgroundColor: '#00000000'
    })
    expect(windowChrome('history', light).visualEffectState).toBeUndefined()
  })

  it('keeps the HUD material of the floating window active though it never takes focus', () => {
    expect(windowChrome('live', dark)).toMatchObject({
      vibrancy: 'hud',
      visualEffectState: 'active',
      backgroundColor: '#00000000'
    })
  })

  it.each(['settings', 'setup'] as const)(
    'keeps the %s window opaque, in the window colour',
    (kind) => {
      expect(windowChrome(kind, light).vibrancy).toBeUndefined()
      expect(windowChrome(kind, light).backgroundColor).toBe(windowBackground.light)
      expect(windowChrome(kind, dark).backgroundColor).toBe(windowBackground.dark)
    }
  )

  it.each([
    ['reduced transparency', { reduceTransparency: true }],
    ['increased contrast', { increaseContrast: true }]
  ])('drops every material under %s', (_, setting) => {
    for (const kind of ['history', 'live'] as const) {
      const chrome = windowChrome(kind, { ...dark, ...setting })
      expect(chrome.vibrancy).toBeUndefined()
      expect(chrome.visualEffectState).toBeUndefined()
      expect(chrome.backgroundColor).toBe(windowBackground.dark)
    }
  })
})
