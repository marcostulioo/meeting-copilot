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

  describe('paused while the Settings window listens for a new one', () => {
    test('pausing lets go of it, so pressing it reaches the window instead of starting a Meeting', async () => {
      const { t, registry, shortcut, presses } = await setUp()

      shortcut.pause()

      expect(registry.registered).toEqual([])
      registry.press('Alt+Command+R')
      expect(presses()).toBe(0)
      expect(shortcut.status).toEqual({
        accelerator: 'Alt+Command+R',
        label: '⌥⌘R',
        registered: true
      })
      expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
    })

    test('resuming registers it again', async () => {
      const { registry, shortcut, presses } = await setUp()
      shortcut.pause()

      shortcut.resume()

      expect(registry.registered).toEqual(['Alt+Command+R'])
      registry.press('Alt+Command+R')
      expect(presses()).toBe(1)
    })

    test('the same shortcut can be chosen again while paused', async () => {
      const { registry, shortcut, changes } = await setUp()
      shortcut.pause()

      const status = shortcut.change('Alt+Command+R')

      expect(status.registered).toBe(true)
      expect(registry.registered).toEqual(['Alt+Command+R'])
      expect(changes).toEqual([status])
      shortcut.resume()
      expect(registry.registered).toEqual(['Alt+Command+R'])
    })

    test('a change while paused registers the new one, and resuming keeps only it', async () => {
      const { t, registry, shortcut, presses } = await setUp()
      shortcut.pause()

      shortcut.change('Shift+Command+K')
      shortcut.resume()

      expect(registry.registered).toEqual(['Shift+Command+K'])
      expect(t.engine.getGlobalShortcut()).toBe('Shift+Command+K')
      registry.press('Shift+Command+K')
      expect(presses()).toBe(1)
    })

    test('a refused change while paused: resuming gives back the old one', async () => {
      const { t, registry, shortcut } = await setUp({ taken: ['Control+Alt+M'] })
      shortcut.pause()

      expect(() => shortcut.change('Control+Alt+M')).toThrow(
        '⌃⌥M is already used by another app or by macOS. ⌥⌘R is still the shortcut.'
      )
      shortcut.resume()

      expect(registry.registered).toEqual(['Alt+Command+R'])
      expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
    })

    test('taken by another app meanwhile: resuming says it no longer works', async () => {
      const { registry, shortcut, changes } = await setUp()
      shortcut.pause()
      registry.takenByOtherApps.add('Alt+Command+R')

      shortcut.resume()

      expect(shortcut.status.registered).toBe(false)
      expect(changes).toEqual([shortcut.status])
    })

    test('resuming without a pause, or twice, changes nothing', async () => {
      const { registry, shortcut, changes } = await setUp()

      shortcut.resume()
      shortcut.pause()
      shortcut.resume()
      shortcut.resume()

      expect(registry.registered).toEqual(['Alt+Command+R'])
      expect(changes).toEqual([])
    })
  })

  test('a shortcut the engine cannot save is let go of, and the old one registered again', async () => {
    const { t, registry, shortcut } = await setUp()
    await t.engine.close()

    expect(() => shortcut.change('Shift+Command+K')).toThrow()

    expect(registry.registered).toEqual(['Alt+Command+R'])
    expect(shortcut.status.accelerator).toBe('Alt+Command+R')
  })
})

describe('the Mark moment shortcut', () => {
  async function setUpMark(options: { taken?: string[] } = {}) {
    t = await startWithFakeWhisperServer({ inference: { body: {} } })
    const registry = new FakeShortcutRegistry()
    for (const accelerator of options.taken ?? []) registry.takenByOtherApps.add(accelerator)
    let marks = 0
    shortcut = createGlobalShortcut({
      engine: t.engine,
      registry,
      onPress: () => marks++,
      purpose: 'mark-moment'
    })
    return { t, registry, shortcut, marks: () => marks }
  }

  test('registers the saved one, ⌥⌘K by default, beside the recording one', async () => {
    const { t, registry, shortcut, marks } = await setUpMark()
    const recording = createGlobalShortcut({ engine: t.engine, registry, onPress: () => {} })

    expect(shortcut.status).toEqual({
      accelerator: 'Alt+Command+K',
      label: '⌥⌘K',
      registered: true
    })
    expect(registry.registered).toEqual(['Alt+Command+K', 'Alt+Command+R'])
    registry.press('Alt+Command+K')
    expect(marks()).toBe(1)
    recording.dispose()
  })

  test('a change is saved as the Mark moment shortcut, leaving the recording one alone', async () => {
    const { t, registry, shortcut } = await setUpMark()

    shortcut.change('Shift+Command+M')

    expect(t.engine.getMarkShortcut()).toBe('Shift+Command+M')
    expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
    expect(registry.registered).toEqual(['Shift+Command+M'])
  })

  test('the recording shortcut, which this app holds, is refused as such, and the other way round', async () => {
    const { t, registry, shortcut } = await setUpMark()
    const recording = createGlobalShortcut({ engine: t.engine, registry, onPress: () => {} })

    expect(() => shortcut.change('Alt+Command+R')).toThrow(
      '⌥⌘R already starts and stops a Meeting: choose another'
    )
    expect(() => recording.change('Alt+Command+K')).toThrow(
      '⌥⌘K already marks a moment: choose another'
    )
    expect(registry.registered).toEqual(['Alt+Command+K', 'Alt+Command+R'])
    recording.dispose()
  })

  test('when none works, says no shortcut marks a moment yet', async () => {
    const { shortcut } = await setUpMark({ taken: ['Alt+Command+K', 'Control+Alt+M'] })

    expect(() => shortcut.change('Control+Alt+M')).toThrow(
      'No shortcut marks a moment until you choose a free one.'
    )
  })
})
