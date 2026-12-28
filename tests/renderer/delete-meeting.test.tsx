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

/** Chooses Move to Trash (Delete Now… while busy) in the detail's More menu. */
async function deleteFromToolbar(): Promise<void> {
  api.chooseFromMenu('delete')
  await userEvent.click(screen.getByRole('button', { name: 'More' }))
}

async function open(meeting: MeetingDetail): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(meeting.title!) }))
  await screen.findByRole('heading', { name: meeting.title! })
}

describe('deleting a Meeting', () => {
  test('moves it to the Trash with no confirmation, removing it from the list and closing it', async () => {
    const doomed = api.save(aMeeting({ title: 'Old standup' }))
    api.save(aMeeting({ title: 'Planning' }))
    render(<HistoryWindow />)
    await open(doomed)

    await deleteFromToolbar()

    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
    expect(api.confirmations).toEqual([])
    expect(screen.queryByRole('button', { name: /Old standup/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Planning/ })).toBeInTheDocument()
    expect(await api.getMeeting(doomed.id)).toBeUndefined()
    expect((await api.listTrash()).map((m) => m.id)).toEqual([doomed.id])
    expect(screen.getByRole('button', { name: /Trash/ })).toHaveTextContent('1')
  })

  test('shows why the Meeting could not be moved to the Trash, and keeps it open', async () => {
    const meeting = api.save(aMeeting({ title: 'Old standup' }))
    api.trashWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)
    await open(meeting)

    await deleteFromToolbar()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not move “Old standup” to the Trash: database is locked'
    )
    expect(screen.getByRole('heading', { name: 'Old standup' })).toBeInTheDocument()
  })

  test('a Meeting being recorded is deleted now after a confirmation, or kept', async () => {
    const meeting = api.save(aMeeting({ title: 'Live call', stage: 'recording' }))
    render(<HistoryWindow />)
    await open(meeting)

    api.confirmWill(false)
    await deleteFromToolbar()
    expect(api.contextMenus.at(-1)?.at(-1)).toEqual({
      id: 'delete',
      label: 'Delete Now…',
      symbol: 'xmark.bin'
    })
    expect(api.confirmations).toEqual([
      expect.objectContaining({ message: 'Delete “Live call” now?', confirm: 'Delete Now' })
    ])
    expect(screen.getByRole('heading', { name: 'Live call' })).toBeInTheDocument()

    api.confirmWill(true)
    await deleteFromToolbar()
    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
    expect(await api.listTrash()).toEqual([])
  })

  test('shows why a Meeting being recorded could not be deleted, and keeps it open', async () => {
    const meeting = api.save(aMeeting({ title: 'Live call', stage: 'recording' }))
    api.deleteWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)
    await open(meeting)

    await deleteFromToolbar()

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not delete “Live call”: database is locked'
    )
    expect(screen.getByRole('heading', { name: 'Live call' })).toBeInTheDocument()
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

  test('follows a Meeting moved to the Trash elsewhere, closing it if it was open', async () => {
    const open1 = api.save(aMeeting({ title: 'Old standup' }))
    const other = api.save(aMeeting({ title: 'Planning' }))
    render(<HistoryWindow />)
    await open(open1)

    await act(async () => api.trashMeeting(other.id))
    expect(screen.queryByRole('button', { name: /Planning/ })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Old standup' })).toBeInTheDocument()

    await act(async () => api.trashMeeting(open1.id))
    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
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
