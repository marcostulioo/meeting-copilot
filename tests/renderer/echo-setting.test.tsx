import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'
import { FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('echo removal in Settings', () => {
  test('is on by default, and turning it off is saved', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    const removeEcho = await screen.findByRole('checkbox', {
      name: 'Remove the call’s echo from what I say'
    })
    expect(removeEcho).toBeChecked()

    await user.click(removeEcho)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('status')

    expect(api.settings.removeEcho).toBe(false)
    expect(removeEcho).not.toBeChecked()
  })
})
