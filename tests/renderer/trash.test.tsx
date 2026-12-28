import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const DAY_MS = 24 * 60 * 60 * 1000
/** A time `days` days ago, so the days left read the same whenever the test runs. */
const daysAgo = (days: number): string => new Date(Date.now() - days * DAY_MS).toISOString()

const trashButton = (): HTMLElement => screen.getByRole('button', { name: /^Trash/ })
const trashList = (): HTMLElement => screen.getByRole('list', { name: 'Meetings in the Trash' })
const trashRow = (name: RegExp): Promise<HTMLElement> =>
  within(trashList()).findByRole('button', { name })

/** Two Meetings in the Trash (one moved there 2 days ago, one 29 days ago) and one outside. */
async function renderWithTrash(): Promise<void> {
  api.saveTrashed(aMeeting({ title: 'Old standup', durationMs: 90_000 }), daysAgo(2))
  api.saveTrashed(aMeeting({ title: 'Ancient retro' }), daysAgo(29.5))
  api.save(aMeeting({ title: 'Planning' }))
  render(<HistoryWindow />)
  await screen.findByRole('button', { name: /Planning/ })
}

async function openTrash(): Promise<void> {
  await userEvent.click(trashButton())
  await screen.findByRole('heading', { level: 1, name: 'Trash' })
}

describe('the Trash', () => {
  test('sits in the sidebar with how many Meetings are in it', async () => {
    await renderWithTrash()

    expect(trashButton()).toHaveTextContent('2')
  })

  test('lists its Meetings, the last moved there first, with when and how long they have left', async () => {
    await renderWithTrash()

    await openTrash()

    const rows = within(trashList()).getAllByRole('button')
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Old standup.*Deleted .*28 days left/),
      expect.stringMatching(/Ancient retro.*Deleted .*1 day left/)
    ])
    expect(trashButton()).toHaveAttribute('aria-pressed', 'true')
    // Search and the Folder chip are about Meetings outside the Trash.
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'No Folder' })).not.toBeInTheDocument()
    expect(screen.getByText(/deleted for good 30 days after/)).toBeInTheDocument()
  })

  test('says so when it is empty, with Empty Trash disabled', async () => {
    api.save(aMeeting({ title: 'Planning' }))
    render(<HistoryWindow />)
    await screen.findByRole('button', { name: /Planning/ })

    await openTrash()

    expect(screen.getByText('The Trash is empty.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Empty Trash' })).toBeDisabled()
    expect(trashButton()).toHaveTextContent(/^Trash$/)
  })

  test('Recent takes the list back to the Meetings outside the Trash', async () => {
    await renderWithTrash()
    await openTrash()

    await userEvent.click(screen.getByRole('button', { name: 'Recent' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Recent' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Planning/ })).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Meetings in the Trash' })).not.toBeInTheDocument()
  })

  test('selecting a Meeting shows it with Restore and Delete Now…', async () => {
    await renderWithTrash()
    await openTrash()

    await userEvent.click(await trashRow(/Old standup/))

    const detail = screen.getByRole('region', { name: 'Old standup' })
    expect(within(detail).getByRole('heading', { name: 'Old standup' })).toBeInTheDocument()
    expect(detail).toHaveTextContent(/1:30/)
    expect(detail).toHaveTextContent(/Deleted .*28 days left/)
    expect(within(detail).getByRole('button', { name: 'Restore' })).toBeEnabled()
    expect(within(detail).getByRole('button', { name: 'Delete Now…' })).toBeEnabled()
    expect(await trashRow(/Old standup/)).toHaveAttribute('aria-current', 'true')
  })

  test('Restore puts the Meeting back in the list and opens it', async () => {
    await renderWithTrash()
    await openTrash()
    await userEvent.click(await trashRow(/Old standup/))

    await userEvent.click(screen.getByRole('button', { name: 'Restore' }))

    expect(await screen.findByRole('heading', { level: 2, name: 'Old standup' })).toBeVisible()
    expect(screen.getByRole('heading', { level: 1, name: 'Recent' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Old standup/ })).toBeInTheDocument()
    expect(trashButton()).toHaveTextContent('1')
  })

  test('the row menu restores, or deletes now after a confirmation', async () => {
    await renderWithTrash()
    await openTrash()

    fireEvent.contextMenu(await trashRow(/Ancient retro/))
    await waitFor(() => expect(api.contextMenus).toHaveLength(1))
    expect(api.contextMenus[0]).toEqual([
      { id: 'restore', label: 'Restore', symbol: 'arrow.uturn.backward' },
      { type: 'separator' },
      { id: 'delete-now', label: 'Delete Now…', symbol: 'xmark.bin' }
    ])

    api.chooseFromMenu('delete-now')
    fireEvent.contextMenu(await trashRow(/Ancient retro/))
    await waitFor(() => expect(api.confirmations).toHaveLength(1))
    expect(api.confirmations[0]).toEqual({
      message: 'Delete “Ancient retro” now?',
      detail:
        'It is deleted for good, with its transcript, Summary and any audio kept. This cannot be undone.',
      confirm: 'Delete Now'
    })
    await waitFor(() =>
      expect(within(trashList()).queryByRole('button', { name: /Ancient retro/ })).toBeNull()
    )

    api.chooseFromMenu('restore')
    fireEvent.contextMenu(await trashRow(/Old standup/))
    expect(await screen.findByText('The Trash is empty.')).toBeInTheDocument()
    expect(api.restored).toHaveLength(1)
    // Restoring from the menu leaves the Trash open, as Finder does.
    expect(screen.getByRole('heading', { level: 1, name: 'Trash' })).toBeInTheDocument()
  })

  test('Delete Now… keeps the Meeting when the User cancels, and closes it once deleted', async () => {
    await renderWithTrash()
    await openTrash()
    await userEvent.click(await trashRow(/Old standup/))

    api.confirmWill(false)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Now…' }))
    expect(api.confirmations).toHaveLength(1)
    expect(await trashRow(/Old standup/)).toBeVisible()

    api.confirmWill(true)
    await userEvent.click(screen.getByRole('button', { name: 'Delete Now…' }))

    expect(await screen.findByText(/Select a Meeting in the Trash/)).toBeInTheDocument()
    expect(within(trashList()).queryByRole('button', { name: /Old standup/ })).toBeNull()
  })

  test('Empty Trash deletes every Meeting in it after a confirmation, or keeps them', async () => {
    await renderWithTrash()
    await openTrash()

    api.confirmWill(false)
    await userEvent.click(screen.getByRole('button', { name: 'Empty Trash' }))
    expect(api.confirmations).toEqual([
      {
        message: 'Empty the Trash?',
        detail:
          'The 2 Meetings in it are deleted for good, with everything produced from them. This cannot be undone.',
        confirm: 'Empty Trash'
      }
    ])
    expect(api.emptiedTrash).toBe(0)

    api.confirmWill(true)
    await userEvent.click(screen.getByRole('button', { name: 'Empty Trash' }))

    expect(await screen.findByText('The Trash is empty.')).toBeInTheDocument()
    expect(api.emptiedTrash).toBe(1)
    expect((await api.listMeetings()).map((m) => m.title)).toEqual(['Planning'])
  })

  test('one Meeting reads as one in the Empty Trash sheet', async () => {
    api.saveTrashed(aMeeting({ title: 'Old standup' }), daysAgo(1))
    render(<HistoryWindow />)
    await openTrash()

    api.confirmWill(false)
    await userEvent.click(screen.getByRole('button', { name: 'Empty Trash' }))

    expect(api.confirmations[0].detail).toMatch(/^The Meeting in it is deleted for good/)
  })

  test('says why a restore, a Delete Now or Empty Trash failed', async () => {
    await renderWithTrash()
    await openTrash()

    api.restoreWillThrow(new Error('database is locked'))
    api.chooseFromMenu('restore')
    fireEvent.contextMenu(await trashRow(/Old standup/))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not restore “Old standup”: database is locked'
    )

    api.deleteWillThrow(new Error('disk full'))
    await userEvent.click(await trashRow(/Old standup/))
    await userEvent.click(screen.getByRole('button', { name: 'Delete Now…' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Could not delete “Old standup”: disk full'
      )
    )

    api.emptyTrashWillThrow(new Error('busy'))
    await userEvent.click(screen.getByRole('button', { name: 'Empty Trash' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Could not empty the Trash: busy')
    )
    expect(await trashRow(/Old standup/)).toBeVisible()
  })

  test('a dismissed row menu does nothing', async () => {
    await renderWithTrash()
    await openTrash()

    api.chooseFromMenu(null)
    fireEvent.contextMenu(await trashRow(/Old standup/))
    await waitFor(() => expect(api.contextMenus).toHaveLength(1))

    expect(api.restored).toEqual([])
    expect(api.confirmations).toEqual([])
  })

  test('follows Meetings moved to the Trash, restored or purged elsewhere', async () => {
    await renderWithTrash()
    await openTrash()
    await userEvent.click(await trashRow(/Ancient retro/))

    const planning = (await api.listMeetings())[0]
    await act(async () => api.trashMeeting(planning.id))
    expect(await trashRow(/Planning/)).toBeVisible()
    expect(trashButton()).toHaveTextContent('3')

    // The hourly housekeeping purges the one shown.
    const retro = (await api.listTrash()).find((m) => m.title === 'Ancient retro')!
    await act(async () => api.deleteMeeting(retro.id))
    expect(await screen.findByText(/Select a Meeting in the Trash/)).toBeInTheDocument()

    await act(async () => api.restoreMeeting(planning.id))
    await waitFor(() =>
      expect(within(trashList()).queryByRole('button', { name: /Planning/ })).toBeNull()
    )
  })
})
