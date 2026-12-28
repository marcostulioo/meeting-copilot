import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { MarkShortcutSetting } from '../../src/renderer/src/MarkShortcutSetting'
import { FakeMeetingCopilotApi } from './fake-api'
import { renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

async function startChanging() {
  const user = userEvent.setup()
  render(<MarkShortcutSetting />)
  await user.click(await screen.findByRole('button', { name: 'Change Mark moment shortcut' }))
  return user
}

describe('the Mark moment shortcut in Settings', () => {
  test('sits next to the recording shortcut in the General pane, each with its own button', async () => {
    await renderSettingsPane('General')

    const mark = await screen.findByRole('region', { name: 'Mark moment' })
    expect(await within(mark).findByText('⌥⌘K')).toBeInTheDocument()
    expect(
      within(mark).getByText(/adds the time to its User Notes from any app/)
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change shortcut' })).toBeInTheDocument()
  })

  test('the next keys pressed with a modifier become the Mark moment shortcut, not the recording one', async () => {
    const user = await startChanging()

    expect(api.shortcutPaused).toBe(true)
    await user.keyboard('{Meta>}{Shift>}m{/Shift}{/Meta}')

    expect(api.markShortcutChanges).toEqual(['Shift+Command+M'])
    expect(api.shortcutChanges).toEqual([])
    expect(api.shortcutPaused).toBe(false)
    expect(await screen.findByText('Shift+Command+M')).toBeInTheDocument()
  })

  test('shows why a shortcut was refused, e.g. the recording one', async () => {
    api.markShortcutWillThrow(new Error('⌥⌘R already starts and stops a Meeting: choose another'))
    const user = await startChanging()

    await user.keyboard('{Alt>}{Meta>}r{/Meta}{/Alt}')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '⌥⌘R already starts and stops a Meeting: choose another'
    )
    expect(screen.getByText('⌥⌘K')).toBeInTheDocument()
  })

  test('says when another app holds it', async () => {
    api.markShortcut = { accelerator: 'Alt+Command+K', label: '⌥⌘K', registered: false }
    render(<MarkShortcutSetting />)

    expect(await screen.findByText(/used by another app or by macOS/)).toBeInTheDocument()
  })
})
