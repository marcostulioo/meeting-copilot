import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const transcribed = (title: string, createdAt: Date, overrides: Partial<MeetingDetail> = {}) =>
  api.save(
    aMeeting({
      title,
      createdAt: createdAt.toISOString(),
      finalTranscript: [
        { id: 1, channel: null, speaker: null, startMs: 0, endMs: 3_000, text: 'Olá.' }
      ],
      ...overrides
    })
  )

describe('copying one Meeting as context', () => {
  test('puts it on the clipboard and says about how many tokens it is', async () => {
    const meeting = transcribed('Planejamento', new Date(2026, 11, 20, 15, 30))
    api.contextWillBe({ tokenEstimate: 1_234, trimmedMeetings: 0, tokenBudget: 150_000 })
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Planejamento/ }))

    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Copied as context (about 1,234 tokens)'
    )
    expect(api.contextCopies).toEqual([[meeting.id]])
  })

  test('says when it was shortened to fit the token budget', async () => {
    transcribed('Planejamento', new Date(2026, 11, 20, 15, 30))
    api.contextWillBe({ tokenEstimate: 1_000, trimmedMeetings: 1, tokenBudget: 1_000 })
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Planejamento/ }))

    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Copied as context (about 1,000 tokens), shortened to fit the 1,000-token budget'
    )
  })

  test('shows why copying failed', async () => {
    transcribed('Planejamento', new Date(2026, 11, 20, 15, 30))
    api.contextCopyWillThrow(new Error('Meeting not found: x'))
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Planejamento/ }))

    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not copy: Meeting not found: x'
    )
  })
})

describe('copying several Meetings as context', () => {
  test('copies the Meetings the User ticks, and only ready ones can be ticked', async () => {
    const a = transcribed('Kickoff', new Date(2026, 11, 1, 9, 0))
    transcribed('Daily', new Date(2026, 11, 2, 9, 0))
    const c = transcribed('Retro', new Date(2026, 11, 3, 9, 0))
    transcribed('Em andamento', new Date(2026, 11, 4, 9, 0), { stage: 'transcribing' })
    api.contextWillBe({ tokenEstimate: 9_000, trimmedMeetings: 0, tokenBudget: 150_000 })
    render(<HistoryWindow />)

    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context…' }))
    expect(screen.queryByRole('checkbox', { name: 'Em andamento' })).not.toBeInTheDocument()
    const copy = screen.getByRole('button', { name: 'Copy 0 Meetings' })
    expect(copy).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Kickoff' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Retro' }))
    await userEvent.click(screen.getByRole('button', { name: 'Copy 2 Meetings' }))

    expect(api.contextCopies).toEqual([[c.id, a.id]])
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Copied 2 Meetings as context (about 9,000 tokens)'
    )
  })

  test('ticks the ready Meetings of a date range', async () => {
    transcribed('Kickoff', new Date(2026, 11, 1, 9, 0))
    const b = transcribed('Daily', new Date(2026, 11, 2, 9, 0))
    const c = transcribed('Retro', new Date(2026, 11, 3, 23, 59))
    transcribed('Planning', new Date(2026, 11, 4, 0, 1))
    api.contextWillBe({ tokenEstimate: 5_000, trimmedMeetings: 1, tokenBudget: 4_000 })
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context…' }))
    const panel = screen.getByRole('group', { name: 'Copy as context' })

    await userEvent.type(within(panel).getByLabelText('From'), '2026-12-02')
    await userEvent.type(within(panel).getByLabelText('To'), '2026-12-03')
    await userEvent.click(within(panel).getByRole('button', { name: 'Select these dates' }))

    expect(screen.getByRole('checkbox', { name: 'Kickoff' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Daily' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Retro' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Planning' })).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Copy 2 Meetings' }))
    expect(api.contextCopies).toEqual([[c.id, b.id]])
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Copied 2 Meetings as context (about 5,000 tokens), 1 shortened to fit the 4,000-token budget'
    )
  })

  test('selects all ready Meetings, and Cancel leaves selecting', async () => {
    transcribed('Kickoff', new Date(2026, 11, 1, 9, 0))
    transcribed('Daily', new Date(2026, 11, 2, 9, 0))
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context…' }))

    await userEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getByRole('button', { name: 'Copy 2 Meetings' })).toBeEnabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Daily' }))
    expect(screen.getByRole('button', { name: 'Copy 1 Meeting' })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy as context…' })).toBeInTheDocument()
  })

  test('copies the Meetings of the Folder shown', async () => {
    const clients = api.saveFolder('Clients')
    const kickoff = transcribed('Kickoff', new Date(2026, 11, 1, 9, 0), { folder: clients })
    transcribed('Daily', new Date(2026, 11, 2, 9, 0))
    const renewal = transcribed('Renewal', new Date(2026, 11, 3, 9, 0), { folder: clients })
    render(<HistoryWindow />)
    const folders = screen.getByRole('navigation', { name: 'Sidebar' })
    await userEvent.click(await within(folders).findByRole('button', { name: /Clients/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Copy as context…' }))

    await userEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.queryByRole('checkbox', { name: 'Daily' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Copy 2 Meetings' }))

    expect(api.contextCopies).toEqual([[renewal.id, kickoff.id]])
  })

  test('says so when no ready Meeting falls in the dates', async () => {
    transcribed('Kickoff', new Date(2026, 11, 1, 9, 0))
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context…' }))
    const panel = screen.getByRole('group', { name: 'Copy as context' })

    await userEvent.type(within(panel).getByLabelText('From'), '2026-12-05')
    await userEvent.type(within(panel).getByLabelText('To'), '2026-12-02')
    await userEvent.click(within(panel).getByRole('button', { name: 'Select these dates' }))

    expect(within(panel).getByRole('status')).toHaveTextContent('No ready Meetings in these dates')
    expect(screen.getByRole('button', { name: 'Copy 0 Meetings' })).toBeDisabled()
  })

  test('leaves the search while selecting, so every ticked Meeting is in view', async () => {
    transcribed('Kickoff', new Date(2026, 11, 1, 9, 0))
    render(<HistoryWindow />)
    const search = await screen.findByRole('searchbox', { name: 'Search Meetings' })
    await userEvent.type(search, 'deploy')

    await userEvent.click(screen.getByRole('button', { name: 'Copy as context…' }))

    expect(search).toHaveValue('')
    expect(search).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Kickoff' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(search).toBeEnabled()
  })

  test('shows why copying failed', async () => {
    transcribed('Kickoff', new Date(2026, 11, 1, 9, 0))
    api.contextCopyWillThrow(new Error('disk full'))
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: 'Copy as context…' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Kickoff' }))

    await userEvent.click(screen.getByRole('button', { name: 'Copy 1 Meeting' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy: disk full')
  })
})

describe('the context token budget in Settings', () => {
  test('shows the budget and applies a new one when the field is left', async () => {
    const user = await renderSettingsPane('General')
    const budget = await screen.findByRole('spinbutton', { name: 'Context token budget' })
    expect(budget).toHaveValue(150_000)

    await user.clear(budget)
    await user.type(budget, '900000')
    await user.tab()

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settings.contextTokenBudget).toBe(900_000)
  })

  test('an empty budget is sent as no number, for the engine to explain', async () => {
    const user = await renderSettingsPane('General')
    const budget = await screen.findByRole('spinbutton', { name: 'Context token budget' })
    api.updateSettingsWillThrow(
      new Error('The context token budget must be a whole number of tokens from 1,000 to 2,000,000')
    )

    await user.clear(budget)
    await user.keyboard('{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent('from 1,000 to 2,000,000')
    expect(budget).toHaveAttribute('aria-invalid', 'true')
  })
})
