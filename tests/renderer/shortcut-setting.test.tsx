import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { FakeMeetingCopilotApi } from './fake-api'
import { renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

async function startChanging() {
  const user = userEvent.setup()
  await renderSettingsPane('General')
  await user.click(await screen.findByRole('button', { name: 'Change shortcut' }))
  return user
}

describe('the global shortcut in Settings', () => {
  test('shows the shortcut and that it works from any app', async () => {
    await renderSettingsPane('General')

    expect(await screen.findByText('⌥⌘R')).toBeInTheDocument()
    expect(screen.getByText(/Starts and stops a Meeting from any app/)).toBeInTheDocument()
  })

  test('says when another app holds it, so pressing it does nothing', async () => {
    api.shortcut = { accelerator: 'Alt+Command+R', label: '⌥⌘R', registered: false }
    await renderSettingsPane('General')

    expect(await screen.findByText(/used by another app or by macOS/)).toHaveTextContent(
      'pressing it does nothing'
    )
  })

  test('the next keys pressed with a modifier become the shortcut', async () => {
    api.shortcutWillBecome({ accelerator: 'Shift+Command+K', label: '⇧⌘K', registered: true })
    const user = await startChanging()

    expect(screen.getByRole('button', { name: /Press the new shortcut/ })).toHaveFocus()
    await user.keyboard('{Meta>}{Shift>}k{/Shift}{/Meta}')

    expect(api.shortcutChanges).toEqual(['Shift+Command+K'])
    expect(await screen.findByText('⇧⌘K')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change shortcut' })).toBeInTheDocument()
  })

  test.each([
    ['{Control>}{Alt>}m{/Alt}{/Control}', 'Control+Alt+M'],
    ['{Alt>}{Meta>}[F5]{/Meta}{/Alt}', 'Alt+Command+F5'],
    ['{Meta>}{ArrowUp}{/Meta}', 'Command+Up'],
    ['{Control>}[Slash]{/Control}', 'Control+/'],
    ['{Meta>}1{/Meta}', 'Command+1'],
    ['{Control>} {/Control}', 'Control+Space']
  ])('%s is sent as %s', async (keys, accelerator) => {
    const user = await startChanging()

    await user.keyboard(keys)

    expect(api.shortcutChanges).toEqual([accelerator])
  })

  test('modifiers alone wait for a key', async () => {
    const user = await startChanging()

    await user.keyboard('{Meta>}{Shift>}{/Shift}{/Meta}')

    expect(api.shortcutChanges).toEqual([])
    expect(screen.getByRole('button', { name: /Press the new shortcut/ })).toBeInTheDocument()
  })

  test('Escape cancels and keeps the shortcut', async () => {
    const user = await startChanging()

    await user.keyboard('{Escape}')

    expect(api.shortcutChanges).toEqual([])
    expect(screen.getByRole('button', { name: 'Change shortcut' })).toBeInTheDocument()
    expect(screen.getByText('⌥⌘R')).toBeInTheDocument()
  })

  test('shows why a shortcut was refused and keeps the old one', async () => {
    api.shortcutWillThrow(
      new Error('⌃⌥M is already used by another app or by macOS. ⌥⌘R is still the shortcut.')
    )
    const user = await startChanging()

    await user.keyboard('{Control>}{Alt>}m{/Alt}{/Control}')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '⌃⌥M is already used by another app or by macOS. ⌥⌘R is still the shortcut.'
    )
    expect(screen.getByText('⌥⌘R')).toBeInTheDocument()
  })

  describe('the shortcut is paused while the window listens', () => {
    test('so the current one can be pressed without starting a Meeting', async () => {
      const user = await startChanging()

      expect(api.shortcutPaused).toBe(true)
      await user.keyboard('{Alt>}{Meta>}r{/Meta}{/Alt}')

      expect(api.shortcutChanges).toEqual(['Alt+Command+R'])
      expect(await screen.findByRole('button', { name: 'Change shortcut' })).toBeInTheDocument()
      expect(api.shortcutPaused).toBe(false)
    })

    test('and back on when Escape cancels', async () => {
      const user = await startChanging()

      await user.keyboard('{Escape}')

      expect(api.shortcutPaused).toBe(false)
    })

    test('and back on when the window stops listening because focus moved', async () => {
      const user = await startChanging()

      await user.click(screen.getByRole('heading', { level: 1, name: 'General' }))

      expect(screen.getByRole('button', { name: 'Change shortcut' })).toBeInTheDocument()
      expect(api.shortcutPaused).toBe(false)
    })

    test('and back on after a refused shortcut', async () => {
      api.shortcutWillThrow(new Error('⌃⌥M is already used by another app or by macOS.'))
      const user = await startChanging()

      await user.keyboard('{Control>}{Alt>}m{/Alt}{/Control}')

      expect(await screen.findByRole('alert')).toBeInTheDocument()
      expect(api.shortcutPaused).toBe(false)
    })
  })
})
