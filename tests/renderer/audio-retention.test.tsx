import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('audio retention in Settings', () => {
  test('deletes audio right away by default, and keeping it longer applies at once', async () => {
    const user = await renderSettingsPane('Recording')
    const retention = await screen.findByRole('combobox', { name: 'Audio after the transcript' })
    expect(retention).toHaveDisplayValue('Delete right away')

    await user.selectOptions(retention, 'Keep for 30 days')
    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settings.audioRetentionDays).toBe(30)

    await user.selectOptions(retention, 'Keep until I delete the Meeting')
    await expect.poll(() => api.settings.audioRetentionDays).toBeNull()
    expect(screen.queryByRole('group', { name: 'Confirm the shorter time' })).toBeNull()
  })

  test('a shorter time asks first, since it deletes audio already kept longer', async () => {
    api.settings = { ...api.settings, audioRetentionDays: 30 }
    const user = await renderSettingsPane('Recording')
    const retention = await screen.findByRole('combobox', { name: 'Audio after the transcript' })

    await user.selectOptions(retention, 'Keep for 7 days')
    const confirm = screen.getByRole('group', { name: 'Confirm the shorter time' })
    expect(confirm).toHaveTextContent('Audio kept longer than this is deleted now')
    expect(retention).toHaveDisplayValue('Keep for 7 days')
    expect(api.settingsChanges).toEqual([])

    await user.click(within(confirm).getByRole('button', { name: 'Delete older audio' }))

    await findSaved()
    expect(api.settings.audioRetentionDays).toBe(7)
    expect(screen.queryByRole('group', { name: 'Confirm the shorter time' })).toBeNull()
  })

  test('cancelling a shorter time keeps the audio and the applied choice', async () => {
    api.settings = { ...api.settings, audioRetentionDays: null }
    const user = await renderSettingsPane('Recording')
    const retention = await screen.findByRole('combobox', { name: 'Audio after the transcript' })

    await user.selectOptions(retention, 'Delete right away')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(retention).toHaveDisplayValue('Keep until I delete the Meeting')
    expect(api.settingsChanges).toEqual([])
  })

  test('a refused shorter time says why and stays to be confirmed again', async () => {
    api.settings = { ...api.settings, audioRetentionDays: 30 }
    const user = await renderSettingsPane('Recording')
    api.updateSettingsWillThrow(new Error('The database is locked'))

    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Audio after the transcript' }),
      'Delete right away'
    )
    await user.click(screen.getByRole('button', { name: 'Delete older audio' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('The database is locked')
    expect(screen.getByRole('group', { name: 'Confirm the shorter time' })).toBeInTheDocument()
  })

  test('picking a longer time again drops the pending shorter one', async () => {
    api.settings = { ...api.settings, audioRetentionDays: 7 }
    const user = await renderSettingsPane('Recording')
    const retention = await screen.findByRole('combobox', { name: 'Audio after the transcript' })

    await user.selectOptions(retention, 'Delete right away')
    await user.selectOptions(retention, 'Keep for 30 days')

    expect(screen.queryByRole('group', { name: 'Confirm the shorter time' })).toBeNull()
    await expect.poll(() => api.settings.audioRetentionDays).toBe(30)
  })

  test('shows a number of days saved earlier even when it is not one of the choices', async () => {
    api.settings = { ...api.settings, audioRetentionDays: 14 }
    await renderSettingsPane('Recording')

    expect(
      await screen.findByRole('combobox', { name: 'Audio after the transcript' })
    ).toHaveDisplayValue('Keep for 14 days')
  })

  test('warns that a shorter retention deletes audio already kept longer', async () => {
    await renderSettingsPane('Recording')

    expect(
      await screen.findByText(/Choosing a shorter time deletes audio already kept longer/)
    ).toBeInTheDocument()
  })
})

describe('a Meeting with kept audio', () => {
  test('says its audio is kept on this Mac, until the engine deletes it', async () => {
    const meeting = api.save(
      aMeeting({ source: 'live', title: 'Client call', audioKeptAt: '2026-12-01T10:00:00.000Z' })
    )
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Client call/ }))

    expect(await screen.findByText('Audio kept on this Mac')).toBeInTheDocument()

    api.save({ ...meeting, audioKeptAt: null })
    act(() => api.emit({ type: 'meeting-audio-deleted', meetingId: meeting.id }))

    await expect.poll(() => screen.queryByText('Audio kept on this Mac')).toBeNull()
  })

  test('says nothing about audio when none is kept', async () => {
    api.save(aMeeting({ source: 'live', title: 'Client call' }))
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Client call/ }))

    await screen.findByText(/Recorded/)
    expect(screen.queryByText('Audio kept on this Mac')).not.toBeInTheDocument()
  })
})

describe('search by meaning in Settings', () => {
  test('covers 30 days by default, and a shorter window applies at once', async () => {
    const user = await renderSettingsPane('General')

    const window = await screen.findByRole('combobox', { name: 'Search by meaning covers' })
    expect(window).toHaveDisplayValue('The last 30 days')
    expect(screen.getByText(/older Meetings are still found by their words/)).toBeInTheDocument()

    await user.selectOptions(window, 'The last 7 days')
    await findSaved()
    expect(api.settings.vectorRetentionDays).toBe(7)
  })

  test('a refused window is explained beside it', async () => {
    const user = await renderSettingsPane('General')
    api.updateSettingsWillThrow(new Error('Search by meaning covers 7, 14, 30 days, not 9'))

    const window = await screen.findByRole('combobox', { name: 'Search by meaning covers' })
    await user.selectOptions(window, 'The last 14 days')

    expect(await screen.findByRole('alert')).toHaveTextContent('not 9')
    expect(window).toHaveAttribute('aria-invalid', 'true')
    expect(window).toHaveDisplayValue('The last 30 days')
  })
})
