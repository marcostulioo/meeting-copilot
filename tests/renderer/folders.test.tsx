import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import type { MeetingDetail } from '../../src/engine/types'
import { aMeeting, aSegmentHit, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const sidebar = (): HTMLElement => screen.getByRole('navigation', { name: 'Sidebar' })
const folders = (): HTMLElement => within(sidebar()).getByRole('list', { name: 'Folders' })
const folderButton = (name: string | RegExp): HTMLElement =>
  within(folders()).getByRole('button', { name })
const findFolder = (name: string | RegExp): Promise<HTMLElement> =>
  within(sidebar()).findByRole('button', { name })
const recent = (): HTMLElement => within(sidebar()).getByRole('button', { name: 'Recent' })
const noFolderChip = (): HTMLElement => screen.getByRole('button', { name: 'No Folder' })
/** The titles the Meeting list shows, in order. */
const listed = (): string[] =>
  within(screen.getByRole('list', { name: 'Meetings' }))
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('.meeting-title')!.textContent!)
const listTitle = (): string =>
  within(screen.getByRole('region', { name: 'Meeting list' })).getByRole('heading', { level: 1 })
    .textContent!

/** Picks a Folder in the open Meeting's Folder chip (its native menu answers `choice`). */
async function moveWithChip(current: string, choice: string): Promise<void> {
  api.chooseFromMenu(choice)
  await userEvent.click(screen.getByRole('button', { name: `Folder: ${current}` }))
}

describe('Folders in the history', () => {
  test('lists the Folders with their Meeting counts and filters the history by one', async () => {
    const clients = api.saveFolder('Clients')
    api.saveFolder('Hiring')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    api.save(aMeeting({ title: 'Standup' }))
    render(<HistoryWindow />)

    expect(await findFolder(/Clients\s*1/)).toBeVisible()
    expect(folderButton(/Hiring\s*0/)).toBeVisible()
    expect(recent()).toHaveAttribute('aria-pressed', 'true')
    expect(listTitle()).toBe('Recent')
    expect(listed()).toEqual(['Standup', 'Kickoff Acme'])

    await userEvent.click(folderButton(/Clients/))
    expect(folderButton(/Clients/)).toHaveAttribute('aria-pressed', 'true')
    expect(recent()).toHaveAttribute('aria-pressed', 'false')
    expect(listTitle()).toBe('Clients')
    expect(await screen.findByRole('button', { name: /Kickoff Acme/ })).toBeVisible()
    expect(listed()).toEqual(['Kickoff Acme'])
    // The "No Folder" filter belongs to Recent.
    expect(screen.queryByRole('button', { name: 'No Folder' })).not.toBeInTheDocument()

    await userEvent.click(folderButton(/Hiring/))
    expect(await screen.findByText('No Meetings in Hiring yet.')).toBeVisible()

    await userEvent.click(recent())
    await screen.findByRole('button', { name: /Kickoff Acme/ })
    expect(listed()).toEqual(['Standup', 'Kickoff Acme'])
  })

  test('“No Folder” filters Recent to the Meetings in no Folder, and turns off again', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    api.save(aMeeting({ title: 'Standup' }))
    render(<HistoryWindow />)
    await screen.findByRole('button', { name: /Kickoff Acme/ })

    await userEvent.click(noFolderChip())
    expect(noFolderChip()).toHaveAttribute('aria-pressed', 'true')
    expect(recent()).toHaveAttribute('aria-pressed', 'true')
    expect(listed()).toEqual(['Standup'])

    await userEvent.click(noFolderChip())
    expect(noFolderChip()).toHaveAttribute('aria-pressed', 'false')
    expect(listed()).toEqual(['Standup', 'Kickoff Acme'])
  })

  test('creates a Folder and shows it', async () => {
    api.save(aMeeting({ title: 'Standup' }))
    render(<HistoryWindow />)

    await userEvent.click(await within(sidebar()).findByRole('button', { name: 'New Folder' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Folder name' }), 'Clients{Enter}')

    expect(await findFolder(/Clients\s*0/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument()
    expect(await api.listFolders()).toMatchObject([{ name: 'Clients' }])
  })

  test('File › New Folder opens the same name field', async () => {
    render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)

    act(() => api.command('new-folder'))

    const name = await screen.findByRole('textbox', { name: 'Folder name' })
    expect(name).toHaveFocus()
    await userEvent.type(name, 'Hiring{Enter}')
    expect(await findFolder(/Hiring\s*0/)).toBeVisible()
  })

  test('shows why the engine refused a Folder name and keeps the form open', async () => {
    api.saveFolder('Clients')
    render(<HistoryWindow />)

    await userEvent.click(await within(sidebar()).findByRole('button', { name: 'New Folder' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Folder name' }), 'clients')
    await userEvent.click(within(sidebar()).getByRole('button', { name: 'Create' }))

    expect(await screen.findByText('There is already a Folder named “Clients”')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Folder name' })).toHaveValue('clients')

    await userEvent.click(within(sidebar()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument()
    expect(screen.queryByText(/already a Folder/)).not.toBeInTheDocument()
  })

  test('offers Rename and Delete in a Folder’s context menu', async () => {
    api.saveFolder('Clients')
    render(<HistoryWindow />)

    fireEvent.contextMenu(await findFolder(/Clients/))

    await vi.waitFor(() => expect(api.contextMenus).toHaveLength(1))
    expect(api.contextMenus[0]).toEqual([
      { id: 'rename', label: 'Rename…', symbol: 'pencil' },
      { type: 'separator' },
      { id: 'delete', label: 'Delete…', symbol: 'trash' }
    ])
    // Dismissing the menu changes nothing.
    expect(folderButton(/Clients/)).toBeVisible()
    expect(api.confirmations).toEqual([])
  })

  test('renames a Folder from its context menu, and its Meetings follow', async () => {
    const clients = api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)
    await open(meeting)

    api.chooseFromMenu('rename')
    fireEvent.contextMenu(folderButton(/Clients/))
    const name = await screen.findByRole('textbox', { name: 'Folder name' })
    expect(name).toHaveValue('Clients')
    await userEvent.clear(name)
    await userEvent.type(name, 'Customers{Enter}')

    expect(await findFolder(/Customers\s*1/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Folder: Customers' })).toBeVisible()
  })

  test('Escape leaves a Folder name unchanged', async () => {
    api.saveFolder('Clients')
    render(<HistoryWindow />)

    api.chooseFromMenu('rename')
    fireEvent.contextMenu(await findFolder(/Clients/))
    await userEvent.type(await screen.findByRole('textbox', { name: 'Folder name' }), ' 2{Escape}')

    expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument()
    expect(folderButton(/Clients/)).toHaveTextContent(/^Clients0$/)
  })

  test('deletes a Folder after confirmation; its Meetings stay, in no Folder', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    api.save(aMeeting({ title: 'Renewal Acme', folder: clients }))
    render(<HistoryWindow />)
    await userEvent.click(await findFolder(/Clients/))

    api.confirmWill(false)
    api.chooseFromMenu('delete')
    fireEvent.contextMenu(folderButton(/Clients/))
    await vi.waitFor(() => expect(api.confirmations).toHaveLength(1))
    expect(api.confirmations[0]).toEqual({
      message: 'Delete the Folder “Clients”?',
      detail: 'Its 2 Meetings stay, in no Folder.',
      confirm: 'Delete Folder'
    })
    expect(folderButton(/Clients/)).toBeVisible()

    api.confirmWill(true)
    api.chooseFromMenu('delete')
    fireEvent.contextMenu(folderButton(/Clients/))

    await vi.waitFor(() =>
      expect(within(sidebar()).queryByRole('button', { name: /Clients/ })).not.toBeInTheDocument()
    )
    expect(await screen.findByRole('button', { name: /Renewal Acme/ })).toBeVisible()
    expect(recent()).toHaveAttribute('aria-pressed', 'true')
    expect(listed()).toEqual(['Renewal Acme', 'Kickoff Acme'])
  })

  test('shows why a Folder could not be deleted and keeps it', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)
    await userEvent.click(await findFolder(/Clients/))
    api.foldersWillThrow(new Error('database is locked'))

    api.chooseFromMenu('delete')
    fireEvent.contextMenu(folderButton(/Clients/))

    expect(
      await screen.findByText('Could not delete the Folder “Clients”: database is locked')
    ).toBeVisible()
    expect(api.confirmations[0].detail).toBe('Its 1 Meeting stay, in no Folder.')
    expect(folderButton(/Clients/)).toHaveAttribute('aria-pressed', 'true')
  })

  test('moves the open Meeting to a Folder, to another and out of it from its Folder chip', async () => {
    api.saveFolder('Clients')
    api.saveFolder('Hiring')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)
    await open(meeting)

    await moveWithChip('No Folder', 'move:folder-1')
    expect(await findFolder(/Clients\s*1/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Folder: Clients' })).toBeVisible()

    await moveWithChip('Clients', 'move:folder-2')
    expect(await findFolder(/Hiring\s*1/)).toBeVisible()
    expect(folderButton(/Clients/)).toHaveTextContent('0')

    await moveWithChip('Hiring', 'move:')
    expect(await findFolder(/Hiring\s*0/)).toBeVisible()
    expect(api.moves.map((m) => m.folderId)).toEqual(['folder-1', 'folder-2', null])
  })

  test('a Meeting moved out of the Folder shown leaves the list but stays open', async () => {
    const clients = api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)
    await userEvent.click(await findFolder(/Clients/))
    await open(meeting)

    await moveWithChip('Clients', 'move:')

    expect(await screen.findByText('No Meetings in Clients yet.')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Kickoff Acme' })).toBeVisible()
  })

  test('shows why the engine refused to move the Meeting', async () => {
    api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)
    await open(meeting)
    api.foldersWillThrow(new Error('database is locked'))

    await moveWithChip('No Folder', 'move:folder-1')

    expect(await screen.findByText('Could not move this Meeting: database is locked')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Folder: No Folder' })).toBeVisible()
  })

  test('moves a Meeting dragged from the list onto a Folder or onto “No Folder”', async () => {
    api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)

    await drag(await screen.findByRole('button', { name: /Kickoff Acme/ }), folderButton(/Clients/))
    expect(await findFolder(/Clients\s*1/)).toBeVisible()

    await drag(screen.getByRole('button', { name: /Kickoff Acme/ }), noFolderChip())
    expect(await findFolder(/Clients\s*0/)).toBeVisible()
    expect(api.moves).toEqual([
      { meetingId: meeting.id, folderId: 'folder-1' },
      { meetingId: meeting.id, folderId: null }
    ])
  })

  test('shows where a dragged Meeting would go, and ignores drops of anything but a Meeting', async () => {
    api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)
    const clients = await findFolder(/Clients/)

    const file = dataTransfer({ Files: '' })
    expect(fireEvent.dragOver(clients, { dataTransfer: file })).toBe(true)
    expect(clients).not.toHaveClass('drop-target')
    fireEvent.drop(clients, { dataTransfer: file })
    expect(api.moves).toEqual([])

    const meeting = dataTransfer()
    fireEvent.dragStart(screen.getByRole('button', { name: /Kickoff Acme/ }), {
      dataTransfer: meeting
    })
    fireEvent.dragOver(clients, { dataTransfer: meeting })
    expect(clients).toHaveClass('drop-target')
    fireEvent.dragLeave(clients, { dataTransfer: meeting })
    expect(clients).not.toHaveClass('drop-target')
  })

  test('shows why a dropped Meeting could not be moved', async () => {
    api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)
    api.foldersWillThrow(new Error('database is locked'))

    await drag(await screen.findByRole('button', { name: /Kickoff Acme/ }), folderButton(/Clients/))

    expect(await screen.findByText('Could not move the Meeting: database is locked')).toBeVisible()
  })

  test('searches within the Folder shown', async () => {
    const clients = api.saveFolder('Clients')
    const acme = api.save(aMeeting({ title: 'Kickoff Acme', folder: clients, finalTranscript }))
    const hiring = api.save(aMeeting({ title: 'Hiring sync', finalTranscript }))
    api.searchFinds('orça', [hit(acme), hit(hiring)])
    render(<HistoryWindow />)
    await userEvent.click(await findFolder(/Clients/))
    const searchbox = screen.getByRole('searchbox', { name: 'Search Meetings' })
    expect(searchbox).toHaveAttribute('placeholder', 'Search in Clients')

    await userEvent.type(searchbox, 'orça')

    const results = await screen.findByRole('list', { name: 'Search results' })
    expect(
      within(results)
        .getAllByRole('listitem')
        .map((i) => i.textContent)
    ).toEqual([expect.stringContaining('Kickoff Acme')])
    expect(api.searchScopes.at(-1)).toEqual({ folderId: clients.id })

    // Switching to Recent and its "No Folder" filter searches again, there.
    await userEvent.click(recent())
    await userEvent.click(noFolderChip())
    expect(await within(results).findByText('Hiring sync')).toBeVisible()
    expect(searchbox).toHaveAttribute('placeholder', 'Search Meetings in no Folder')

    await userEvent.click(noFolderChip())
    await within(results).findByText('Kickoff Acme')
    expect(within(results).getAllByRole('listitem')).toHaveLength(2)
    expect(api.searchScopes.at(-1)).toBeUndefined()
  })

  test('keeps interrupted Meetings in view whatever the Folder shown', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Cut short', stage: 'interrupted', failureReason: 'crash' }))
    render(<HistoryWindow />)
    await userEvent.click(await findFolder(/Clients/))

    expect(await screen.findByText('No Meetings in Clients yet.')).toBeVisible()
    expect(screen.getByText(/Cut short/)).toBeVisible()
    expect(clients.name).toBe('Clients')
  })

  test('says when every Meeting is in a Folder', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)
    await screen.findByRole('button', { name: /Kickoff Acme/ })

    await userEvent.click(noFolderChip())

    expect(await screen.findByText('Every Meeting is in a Folder.')).toBeVisible()
  })
})

const finalTranscript = [
  { id: 1, channel: null, speaker: null, startMs: 0, endMs: 4_000, text: 'O orçamento.' }
]

const hit = (meeting: MeetingDetail) =>
  aSegmentHit(meeting, 1, [{ text: 'orçamento', matched: true }])

async function open(meeting: MeetingDetail): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(meeting.title!) }))
  await screen.findByRole('heading', { name: meeting.title! })
}

/** A stand-in for the browser's DataTransfer (jsdom has none), holding data by type. */
function dataTransfer(initial: Record<string, string> = {}): DataTransfer {
  const data = new Map(Object.entries(initial))
  return {
    get types() {
      return [...data.keys()]
    },
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
    dropEffect: 'none',
    effectAllowed: 'all'
  } as unknown as DataTransfer
}

/** Drags `item` onto `target`, as the User does with the mouse. */
async function drag(item: HTMLElement, target: HTMLElement): Promise<void> {
  const transfer = dataTransfer()
  fireEvent.dragStart(item, { dataTransfer: transfer })
  fireEvent.dragEnter(target, { dataTransfer: transfer })
  fireEvent.dragOver(target, { dataTransfer: transfer })
  fireEvent.drop(target, { dataTransfer: transfer })
  fireEvent.dragEnd(item, { dataTransfer: transfer })
}
