import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'
import { FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const callApps = () => screen.findByRole('list', { name: 'Call apps' })
const save = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await screen.findByRole('status')
}

describe('calls in Settings', () => {
  test('both are off by default, and turning them on is saved', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    const offer = await screen.findByRole('checkbox', {
      name: 'Offer to record when a call starts'
    })
    const stop = screen.getByRole('checkbox', { name: 'Stop recording when the call ends' })
    expect(offer).not.toBeChecked()
    expect(stop).not.toBeChecked()

    await user.click(offer)
    await user.click(stop)
    await save(user)

    expect(api.settings).toMatchObject({ offerToRecordCalls: true, stopWhenCallEnds: true })
    expect(await screen.findByText(/Watching for calls/)).toBeInTheDocument()
  })

  test('lists the call apps by name with their bundle ids', async () => {
    api.settings = { ...api.settings, callApps: ['us.zoom.xos', 'com.example.Calls'] }
    render(<SettingsWindow />)

    const items = within(await callApps()).getAllByRole('listitem')

    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Zoom us.zoom.xos'),
      // An app the User added is shown by its bundle id alone.
      expect.stringContaining('com.example.Calls')
    ])
  })

  test('removing one and adding one by bundle id is saved', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    await callApps()

    await user.click(screen.getByRole('button', { name: 'Remove Zoom' }))
    const add = screen.getByRole('textbox', { name: 'Add a call app by bundle id' })
    await user.type(add, '  com.example.Calls ')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await user.type(add, 'net.whatsapp.WhatsApp{Enter}')
    await save(user)

    expect(api.settings.callApps).toEqual([
      'com.google.Chrome',
      'com.example.Calls',
      'net.whatsapp.WhatsApp'
    ])
    expect(add).toHaveValue('')
  })

  test('adding a blank or listed bundle id does nothing', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    await callApps()
    const add = screen.getByRole('textbox', { name: 'Add a call app by bundle id' })

    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
    await user.type(add, 'US.ZOOM.XOS{Enter}')
    await user.type(add, '   {Enter}')

    expect(within(await callApps()).getAllByRole('listitem')).toHaveLength(2)
  })

  test('offers to add an app that used the microphone recently and is not listed', async () => {
    const user = userEvent.setup()
    api.callDetectionStatus = {
      watcher: { state: 'running' },
      recentMicrophoneApps: [
        { bundleId: 'com.apple.VoiceMemos', name: 'Voice Memos' },
        { bundleId: 'us.zoom.xos', name: 'zoom.us' }
      ]
    }
    render(<SettingsWindow />)

    await user.click(await screen.findByRole('button', { name: 'Add Voice Memos' }))
    expect(screen.queryByRole('button', { name: 'Add Voice Memos' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add zoom/ })).not.toBeInTheDocument()
    await save(user)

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
    render(<SettingsWindow />)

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
    render(<SettingsWindow />)

    expect(
      await screen.findByText(
        'Call detection stopped: It stopped (exit code 3). Turn it off and on again.'
      )
    ).toBeInTheDocument()
  })

  test('with only stopping on, says the helper runs only while a Meeting records', async () => {
    api.settings = { ...api.settings, stopWhenCallEnds: true }
    render(<SettingsWindow />)

    expect(await screen.findByText(/only while a Meeting records/)).toBeInTheDocument()
  })

  test('shows when the helper is starting', async () => {
    api.settings = { ...api.settings, offerToRecordCalls: true }
    api.callDetectionStatus = { watcher: { state: 'starting' }, recentMicrophoneApps: [] }
    render(<SettingsWindow />)

    expect(await screen.findByText('Starting call detection…')).toBeInTheDocument()
  })

  test('shows the engine’s refusal of a bundle id', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    await callApps()
    api.updateSettingsWillThrow(new Error('"zoom app" is not a bundle id'))

    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('"zoom app" is not a bundle id')
  })
})
