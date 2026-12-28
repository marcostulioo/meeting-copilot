import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('echo removal in Settings', () => {
  test('is on by default, and turning it off applies at once', async () => {
    const user = await renderSettingsPane('Recording')
    const removeEcho = await screen.findByRole('checkbox', {
      name: 'Remove the call’s echo from what I say'
    })
    expect(removeEcho).toBeChecked()

    await user.click(removeEcho)

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settings.removeEcho).toBe(false)
    expect(removeEcho).not.toBeChecked()
  })

  test('a refused change says why and leaves the box as it was', async () => {
    const user = await renderSettingsPane('Recording')
    api.updateSettingsWillThrow(new Error('Echo removal must be on or off (true or false)'))
    const removeEcho = await screen.findByRole('checkbox', {
      name: 'Remove the call’s echo from what I say'
    })

    await user.click(removeEcho)

    expect(await screen.findByRole('alert')).toHaveTextContent('Echo removal must be on or off')
    expect(removeEcho).toBeChecked()
  })
})
