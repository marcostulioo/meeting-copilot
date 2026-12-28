import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const callApps = () => screen.findByRole('list', { name: 'Call apps' })

describe('calls in Settings', () => {
  test('both are off by default, and turning them on applies at once', async () => {
    const user = await renderSettingsPane('Calls')
    const offer = await screen.findByRole('checkbox', {
      name: 'Offer to record when a call starts'
    })
    const stop = screen.getByRole('checkbox', { name: 'Stop recording when the call ends' })
    expect(offer).not.toBeChecked()
    expect(stop).not.toBeChecked()

    await user.click(offer)
    await findSaved()
    expect(api.settings.offerToRecordCalls).toBe(true)
    await user.click(stop)
    await expect.poll(() => api.settings.stopWhenCallEnds).toBe(true)

    expect(api.settingsChanges).toEqual([{ offerToRecordCalls: true }, { stopWhenCallEnds: true }])
    expect(api.settings).toMatchObject({ offerToRecordCalls: true, stopWhenCallEnds: true })
    expect(await screen.findByText(/Watching for calls/)).toBeInTheDocument()
  })

  test('lists the call apps by name with their bundle ids', async () => {
    api.settings = { ...api.settings, callApps: ['us.zoom.xos', 'com.example.Calls'] }
    await renderSettingsPane('Calls')

    const items = within(await callApps()).getAllByRole('listitem')

    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Zoom us.zoom.xos'),
      // An app the User added is shown by its bundle id alone.
      expect.stringContaining('com.example.Calls')
    ])
  })

  test('removing one and adding one by bundle id applies each at once', async () => {
    const user = await renderSettingsPane('Calls')
    await callApps()

    await user.click(screen.getByRole('button', { name: 'Remove Zoom' }))
    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settings.callApps).toEqual(['com.google.Chrome'])
    const add = screen.getByRole('textbox', { name: 'Add a call app by bundle id' })
    await user.type(add, '  com.example.Calls ')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await user.type(add, 'net.whatsapp.WhatsApp{Enter}')
    await expect.poll(() => api.settings.callApps).toHaveLength(3)

    expect(api.settings.callApps).toEqual([
      'com.google.Chrome',
      'com.example.Calls',
      'net.whatsapp.WhatsApp'
    ])
    expect(add).toHaveValue('')
  })

  test('adding a blank or listed bundle id does nothing', async () => {
    const user = await renderSettingsPane('Calls')
    await callApps()
    const add = screen.getByRole('textbox', { name: 'Add a call app by bundle id' })

    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
    await user.type(add, 'US.ZOOM.XOS{Enter}')
    await user.type(add, '   {Enter}')

    expect(within(await callApps()).getAllByRole('listitem')).toHaveLength(2)
  })

  test('offers to add an app that used the microphone recently and is not listed', async () => {
    api.callDetectionStatus = {
      watcher: { state: 'running' },
      recentMicrophoneApps: [
        { bundleId: 'com.apple.VoiceMemos', name: 'Voice Memos' },
        { bundleId: 'us.zoom.xos', name: 'zoom.us' }
      ]
    }
    const user = await renderSettingsPane('Calls')

    await user.click(await screen.findByRole('button', { name: 'Add Voice Memos' }))
    await findSaved()
    expect(screen.queryByRole('button', { name: 'Add Voice Memos' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add zoom/ })).not.toBeInTheDocument()

    expect(api.settings.callApps).toEqual([
      'us.zoom.xos',
      'com.google.Chrome',
      'com.apple.VoiceMemos'
    ])
  })

  test('says why call detection is unavailable', async () => {
    api.callDetectionStatus = {
      watcher: { state: 'unavailable', reason: 'Install the Command Line Tools.' },
      recentMicrophoneApps: []
    }
    await renderSettingsPane('Calls')

    expect(
      await screen.findByText('Call detection is unavailable: Install the Command Line Tools.')
    ).toBeInTheDocument()
  })

  test('says when the helper stopped, and how to restart it', async () => {
    api.settings = { ...api.settings, offerToRecordCalls: true }
    api.callDetectionStatus = {
      watcher: { state: 'failed', reason: 'It stopped (exit code 3). Turn it off and on again.' },
      recentMicrophoneApps: []
    }
    await renderSettingsPane('Calls')

    expect(
      await screen.findByText(
        'Call detection stopped: It stopped (exit code 3). Turn it off and on again.'
      )
    ).toBeInTheDocument()
  })

  test('with only stopping on, says the helper runs only while a Meeting records', async () => {
    api.settings = { ...api.settings, stopWhenCallEnds: true }
    await renderSettingsPane('Calls')

    expect(await screen.findByText(/only while a Meeting records/)).toBeInTheDocument()
  })

  test('shows when the helper is starting', async () => {
    api.settings = { ...api.settings, offerToRecordCalls: true }
    api.callDetectionStatus = { watcher: { state: 'starting' }, recentMicrophoneApps: [] }
    await renderSettingsPane('Calls')

    expect(await screen.findByText('Starting call detection…')).toBeInTheDocument()
  })

  test('shows the engine’s refusal of a bundle id and keeps it in the field to fix', async () => {
    const user = await renderSettingsPane('Calls')
    await callApps()
    api.updateSettingsWillThrow(new Error('"zoom app" is not a bundle id'))
    const add = screen.getByRole('textbox', { name: 'Add a call app by bundle id' })

    await user.type(add, 'zoom app{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent('"zoom app" is not a bundle id')
    expect(add).toHaveValue('zoom app')
    expect(add).toHaveAttribute('aria-invalid', 'true')
    expect(within(await callApps()).getAllByRole('listitem')).toHaveLength(2)

    await user.type(add, 'x')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
