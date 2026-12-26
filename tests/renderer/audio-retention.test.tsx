import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('audio retention in Settings', () => {
  test('deletes audio right away by default, and saves the choice to keep it', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    const retention = await screen.findByRole('combobox', { name: 'Audio after the transcript' })
    expect(retention).toHaveDisplayValue('Delete right away')

    await user.selectOptions(retention, 'Keep for 30 days')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('status')
    expect(api.settings.audioRetentionDays).toBe(30)

    await user.selectOptions(retention, 'Keep until I delete the Meeting')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('status')
    expect(api.settings.audioRetentionDays).toBeNull()
  })

  test('shows a number of days saved earlier even when it is not one of the choices', async () => {
    api.settings = { ...api.settings, audioRetentionDays: 14 }
    render(<SettingsWindow />)

    expect(
      await screen.findByRole('combobox', { name: 'Audio after the transcript' })
    ).toHaveDisplayValue('Keep for 14 days')
  })

  test('warns that a shorter retention deletes audio already kept longer', async () => {
    render(<SettingsWindow />)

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
  test('covers 30 days by default, and saves a shorter window', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    const window = await screen.findByRole('combobox', { name: 'Search by meaning covers' })
    expect(window).toHaveDisplayValue('The last 30 days')
    expect(screen.getByText(/older Meetings are still found by their words/)).toBeInTheDocument()

    await user.selectOptions(window, 'The last 7 days')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('status')
    expect(api.settings.vectorRetentionDays).toBe(7)
  })
})
