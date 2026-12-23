import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, test } from 'vitest'
import { startWithFakeWhisperServer } from '../support/fake-whisper'
import type { TestEngine } from '../support/engine'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const start = (dataDir?: string): Promise<TestEngine> =>
  startWithFakeWhisperServer({ inference: { body: {} } }, dataDir ? { dataDir } : {})

describe('the global shortcut', () => {
  test('is ⌥⌘R until the User changes it', async () => {
    t = await start()

    expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
  })

  test('is stored the way Electron and the menus write it, and kept across a restart', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await start(dataDir)
      expect(before.engine.setGlobalShortcut(' cmd+shift+k ')).toBe('Shift+Command+K')
      await before.dispose()

      t = await start(dataDir)
      expect(t.engine.getGlobalShortcut()).toBe('Shift+Command+K')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  test.each([
    ['Command+Alt+R', 'Alt+Command+R'],
    ['CommandOrControl+Option+F5', 'Alt+Command+F5'],
    ['ctrl+alt+shift+cmd+space', 'Control+Alt+Shift+Command+Space'],
    ['Control+/', 'Control+/'],
    ['Alt+Command+Up', 'Alt+Command+Up'],
    ['Command+1', 'Command+1']
  ])('accepts %j as %j', async (accelerator, stored) => {
    t = await start()

    expect(t.engine.setGlobalShortcut(accelerator)).toBe(stored)
  })

  test.each([
    ['', 'Choose a key with Command, Control or Option'],
    ['R', 'Choose a key with Command, Control or Option'],
    ['Shift+R', 'Choose a key with Command, Control or Option'],
    ['Command+Alt', '"Command+Alt" has no key besides its modifiers'],
    ['Command+R+T', '"Command+R+T" is not a shortcut: "R" is not a modifier'],
    ['Hyper+R', '"Hyper+R" is not a shortcut: "Hyper" is not a modifier'],
    ['Command+Ç', '"Command+Ç" is not a shortcut: "Ç" is not a key it can use'],
    ['Command+Command+R', '"Command+Command+R" names a modifier twice']
  ])('refuses %j and keeps the shortcut it had', async (accelerator, reason) => {
    t = await start()

    expect(() => t!.engine.setGlobalShortcut(accelerator)).toThrow(reason)
    expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
  })

  test('a stored shortcut that is no longer valid falls back to ⌥⌘R', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await start(dataDir)
      before.engine.setGlobalShortcut('Control+K')
      await before.dispose()
      // Only a hand-edited (or older) database can hold such a value: the interface refuses it.
      const db = new DatabaseSync(join(dataDir, 'meeting-copilot.sqlite'))
      db.prepare(`UPDATE settings SET value = ? WHERE key = 'globalShortcut'`).run(
        JSON.stringify('Hyper+K')
      )
      db.close()

      t = await start(dataDir)
      expect(t.engine.getGlobalShortcut()).toBe('Alt+Command+R')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
