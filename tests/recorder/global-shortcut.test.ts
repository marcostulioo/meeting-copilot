import { afterEach, describe, expect, test } from 'vitest'
import {
  createGlobalShortcut,
  type GlobalShortcut,
  type ShortcutStatus
} from '../../src/recorder/global-shortcut'
import type { TestEngine } from '../support/engine'
import { startWithFakeWhisperServer } from '../support/fake-whisper'
import { FakeShortcutRegistry } from './fakes'

let t: TestEngine | undefined
let shortcut: GlobalShortcut | undefined
afterEach(async () => {
  shortcut?.dispose()
  shortcut = undefined
  await t?.dispose()
  t = undefined
})

async function setUp(options: { taken?: string[]; saved?: string } = {}) {
  t = await startWithFakeWhisperServer({ inference: { body: {} } })
  if (options.saved) t.engine.setGlobalShortcut(options.saved)
  const registry = new FakeShortcutRegistry()
  for (const accelerator of options.taken ?? []) registry.takenByOtherApps.add(accelerator)
  let presses = 0
  shortcut = createGlobalShortcut({ engine: t.engine, registry, onPress: () => presses++ })
  const changes: ShortcutStatus[] = []
  shortcut.subscribe((status) => changes.push(status))
  return { t, registry, shortcut, changes, presses: () => presses }
}

describe('the global shortcut', () => {
  test('registers the saved one at start, ⌥⌘R by default, and pressing it toggles', async () => {
    const { registry, shortcut, presses } = await setUp()

    expect(shortcut.status).toEqual({
      accelerator: 'Alt+Command+R',
      label: '⌥⌘R',
      registered: true
    })
    registry.press('Alt+Command+R')
    expect(presses()).toBe(1)
  })

  test('taken by another app at start: not registered, and says so', async () => {
    const { registry, shortcut } = await setUp({ taken: ['Alt+Command+R'] })

    expect(shortcut.status).toEqual({
      accelerator: 'Alt+Command+R',
      label: '⌥⌘R',
      registered: false
    })
    expect(registry.registered).toEqual([])
  })

  test('changing it registers the new one, lets go of the old one and saves it', async () => {
    const { t, registry, shortcut, changes, presses } = await setUp()

    const status = shortcut.change('cmd+shift+k')

    expect(status).toEqual({ accelerator: 'Shift+Command+K', label: '⇧⌘K', registered: true })
    expect(shortcut.status).toEqual(status)
    expect(changes).toEqual([status])
    expect(registry.registered).toEqual(['Shift+Command+K'])
    expect(t.engine.getGlobalShortcut()).toBe('Shift+Command+K')
    registry.press('Alt+Command+R')
    registry.press('Shift+Command+K')
    expect(presses()).toBe(1)
  })

  test('one taken by another app is refused, and the old one stays registered and saved', async () => {
    const { t, registry, shortcut, changes } = await setUp({ taken: ['Control+Alt+M'] })

    expect(() => shortcut.change('Control+Option+M')).toThrow(
      '⌃⌥M is already used by another app or by macOS. ⌥⌘R is still the shortcut.'
    )
    expect(shortcut.status.accelerator).toBe('Alt+Command+R')
    expect(registry.registered).toEqual(['Alt+Command+R'])
    expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
    expect(changes).toEqual([])
  })

  test('when the old one was not registered either, says no shortcut works yet', async () => {
    const { shortcut } = await setUp({ taken: ['Alt+Command+R', 'Control+Alt+M'] })

    expect(() => shortcut.change('Control+Alt+M')).toThrow(
      '⌃⌥M is already used by another app or by macOS. No shortcut starts a Meeting until you choose a free one.'
    )
  })

  test('one that is not a shortcut is refused with the reason, and nothing changes', async () => {
    const { registry, shortcut } = await setUp()

    expect(() => shortcut.change('Shift+R')).toThrow('Choose a key with Command, Control or Option')
    expect(registry.registered).toEqual(['Alt+Command+R'])
  })

  test('choosing the one it has changes nothing', async () => {
    const { registry, shortcut, changes } = await setUp()

    expect(shortcut.change('Command+Alt+R').registered).toBe(true)
    expect(registry.registered).toEqual(['Alt+Command+R'])
    expect(changes).toEqual([])
  })

  test('choosing it again after another app let go of it registers it', async () => {
    const { registry, shortcut, changes } = await setUp({ taken: ['Alt+Command+R'] })
    registry.takenByOtherApps.clear()

    expect(shortcut.change('Alt+Command+R').registered).toBe(true)
    expect(registry.registered).toEqual(['Alt+Command+R'])
    expect(changes).toHaveLength(1)
  })

  test('a saved shortcut other than the default is the one registered at start', async () => {
    const { registry, shortcut } = await setUp({ saved: 'Control+F5' })

    expect(shortcut.status.label).toBe('⌃F5')
    expect(registry.registered).toEqual(['Control+F5'])
  })

  test('a registry that throws counts as taken', async () => {
    const { registry, shortcut } = await setUp()
    registry.register = () => {
      throw new Error('conversion failed')
    }

    expect(() => shortcut.change('Control+K')).toThrow('⌃K is already used by another app')
    expect(shortcut.status.accelerator).toBe('Alt+Command+R')
  })

  test('disposing lets go of it', async () => {
    const { registry, shortcut } = await setUp()

    shortcut.dispose()

    expect(registry.registered).toEqual([])
  })
})
