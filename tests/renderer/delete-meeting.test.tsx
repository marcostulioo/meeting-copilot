import { act, render, screen } from '@testing-library/react'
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

/** Chooses Delete… in the detail's More menu. */
async function deleteFromToolbar(): Promise<void> {
  api.chooseFromMenu('delete')
  await userEvent.click(screen.getByRole('button', { name: 'More' }))
}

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

    await deleteFromToolbar()
    expect(api.confirmations).toEqual([
      {
        message: 'Delete “Old standup”?',
        detail:
          'Its transcript and everything produced from it are deleted. This cannot be undone.',
        confirm: 'Delete Meeting'
      }
    ])

    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Old standup/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Planning/ })).toBeInTheDocument()
    expect(await api.getMeeting(doomed.id)).toBeUndefined()
  })

  test('keeps the Meeting when the User cancels', async () => {
    const meeting = api.save(aMeeting({ title: 'Old standup' }))
    render(<HistoryWindow />)
    await open(meeting)

    api.confirmWill(false)
    await deleteFromToolbar()

    expect(api.confirmations).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Old standup' })).toBeInTheDocument()
    expect(await api.getMeeting(meeting.id)).toBeDefined()
  })

  test('shows why the Meeting could not be deleted, and keeps it open', async () => {
    const meeting = api.save(aMeeting({ title: 'Old standup' }))
    api.deleteWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)
    await open(meeting)

    await deleteFromToolbar()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not delete “Old standup”: database is locked'
    )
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
    await deleteFromToolbar()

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
