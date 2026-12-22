import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import type { MeetingDetail } from '../../src/engine/types'
import { aMeeting, aSegmentHit, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

async function open(meeting: MeetingDetail): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(meeting.title!) }))
  await screen.findByRole('heading', { name: meeting.title! })
}

describe('deleting a Meeting', () => {
  test('asks for confirmation, then removes it from the list and closes it', async () => {
    const doomed = api.save(aMeeting({ title: 'Old standup' }))
    api.save(aMeeting({ title: 'Planning' }))
    render(<HistoryWindow />)
    await open(doomed)

    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this Meeting?' })
    expect(dialog).toHaveTextContent('This cannot be undone.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Meeting' }))

    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Old standup/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Planning/ })).toBeInTheDocument()
    expect(await api.getMeeting(doomed.id)).toBeUndefined()
  })

  test('keeps the Meeting when the User cancels', async () => {
    const meeting = api.save(aMeeting({ title: 'Old standup' }))
    render(<HistoryWindow />)
    await open(meeting)

    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Old standup' })).toBeInTheDocument()
    expect(await api.getMeeting(meeting.id)).toBeDefined()
  })

  test('shows why the Meeting could not be deleted, and keeps it open', async () => {
    const meeting = api.save(aMeeting({ title: 'Old standup' }))
    api.deleteWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)
    await open(meeting)

    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete Meeting' }))

    expect(
      await screen.findByText('Could not delete this Meeting: database is locked')
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Old standup' })).toBeInTheDocument()
  })

  test('updates the search results after deleting a Meeting that matched', async () => {
    const doomed = api.save(
      aMeeting({
        title: 'Old standup',
        finalTranscript: [
          { id: 1, channel: null, speaker: null, startMs: 0, endMs: 2_000, text: 'Orçamento.' }
        ]
      })
    )
    api.searchFinds('orçamento', [aSegmentHit(doomed, 1, [{ text: 'Orçamento', matched: true }])])
    render(<HistoryWindow />)
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search Meetings' }), 'orçamento')
    await userEvent.click(await screen.findByRole('button', { name: /Old standup/ }))
    await screen.findByRole('heading', { name: 'Old standup' })
    const searchesBefore = api.searches.length

    api.searchFinds('orçamento', [])
    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete Meeting' }))

    expect(await screen.findByText('No Meetings match “orçamento”.')).toBeInTheDocument()
    expect(api.searches.length).toBeGreaterThan(searchesBefore)
  })

  test('follows a Meeting deleted elsewhere, closing it if it was open', async () => {
    const open1 = api.save(aMeeting({ title: 'Old standup' }))
    const other = api.save(aMeeting({ title: 'Planning' }))
    render(<HistoryWindow />)
    await open(open1)

    await act(async () => api.deleteMeeting(other.id))
    expect(screen.queryByRole('button', { name: /Planning/ })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Old standup' })).toBeInTheDocument()

    await act(async () => api.deleteMeeting(open1.id))
    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
  })
})
