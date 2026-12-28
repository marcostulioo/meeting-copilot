import { describe, expect, it } from 'vitest'
import { TOOLBAR_HEIGHT, windowChrome, type Appearance } from '../../src/desktop/window-chrome'
import { designTokens } from '../main/tokens'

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

  it.each(['history', 'settings', 'setup'] as const)(
    'gives the %s window the sidebar material behind a transparent page',
    (kind) => {
      expect(windowChrome(kind, light)).toMatchObject({
        vibrancy: 'sidebar',
        backgroundColor: '#00000000'
      })
      expect(windowChrome(kind, dark).vibrancy).toBe('sidebar')
      expect(windowChrome(kind, light).visualEffectState).toBeUndefined()
    }
  )

  it('keeps the HUD material of the floating window active though it never takes focus', () => {
    expect(windowChrome('live', dark)).toMatchObject({
      vibrancy: 'hud',
      visualEffectState: 'active',
      backgroundColor: '#00000000'
    })
  })

  it.each([
    ['reduced transparency', { reduceTransparency: true }],
    ['increased contrast', { increaseContrast: true }]
  ])('drops every material under %s', (_, setting) => {
    for (const kind of ['history', 'settings', 'setup', 'live'] as const) {
      const chrome = windowChrome(kind, { ...dark, ...setting })
      expect(chrome.vibrancy).toBeUndefined()
      expect(chrome.visualEffectState).toBeUndefined()
      expect(chrome.backgroundColor).toBe(windowBackground.dark)
      expect(windowChrome(kind, { ...light, ...setting }).backgroundColor).toBe(
        windowBackground.light
      )
    }
  })
})
