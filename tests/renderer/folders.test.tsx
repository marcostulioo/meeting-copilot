import { fireEvent, render, screen, within } from '@testing-library/react'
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

const folders = (): HTMLElement => screen.getByRole('navigation', { name: 'Folders' })
const folderButton = (name: string | RegExp): HTMLElement =>
  within(folders()).getByRole('button', { name })
/** The titles the Meeting list shows, in order. */
const listed = (): string[] =>
  within(screen.getByRole('list', { name: 'Meetings' }))
    .queryAllByRole('listitem')
    .map((item) => item.querySelector('.meeting-title')!.textContent!)

describe('Folders in the history', () => {
  test('lists the Folders with their Meeting counts and filters the history by one', async () => {
    const clients = api.saveFolder('Clients')
    api.saveFolder('Hiring')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    api.save(aMeeting({ title: 'Standup' }))
    render(<HistoryWindow />)

    expect(await within(folders()).findByRole('button', { name: /Clients\s*1/ })).toBeVisible()
    expect(folderButton(/Hiring\s*0/)).toBeVisible()
    expect(folderButton('All Meetings')).toHaveAttribute('aria-pressed', 'true')
    expect(listed()).toEqual(['Standup', 'Kickoff Acme'])

    await userEvent.click(folderButton(/Clients/))
    expect(folderButton(/Clients/)).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('button', { name: /Kickoff Acme/ })).toBeVisible()
    expect(listed()).toEqual(['Kickoff Acme'])

    await userEvent.click(folderButton('No Folder'))
    expect(await screen.findByRole('button', { name: /Standup/ })).toBeVisible()
    expect(listed()).toEqual(['Standup'])

    await userEvent.click(folderButton(/Hiring/))
    expect(await screen.findByText('No Meetings in Hiring yet.')).toBeVisible()

    await userEvent.click(folderButton('All Meetings'))
    await screen.findByRole('button', { name: /Kickoff Acme/ })
    expect(listed()).toEqual(['Standup', 'Kickoff Acme'])
  })

  test('creates a Folder and shows it', async () => {
    api.save(aMeeting({ title: 'Standup' }))
    render(<HistoryWindow />)

    await userEvent.click(await within(folders()).findByRole('button', { name: 'New Folder…' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Folder name' }), 'Clients{Enter}')

    expect(await within(folders()).findByRole('button', { name: /Clients\s*0/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument()
    expect(await api.listFolders()).toMatchObject([{ name: 'Clients' }])
  })

  test('shows why the engine refused a Folder name and keeps the form open', async () => {
    api.saveFolder('Clients')
    render(<HistoryWindow />)

    await userEvent.click(await within(folders()).findByRole('button', { name: 'New Folder…' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Folder name' }), 'clients')
    await userEvent.click(within(folders()).getByRole('button', { name: 'Create' }))

    expect(await screen.findByText('There is already a Folder named “Clients”')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Folder name' })).toHaveValue('clients')

    await userEvent.click(within(folders()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument()
    expect(screen.queryByText(/already a Folder/)).not.toBeInTheDocument()
  })

  test('renames the Folder shown, and its Meetings follow', async () => {
    const clients = api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)
    await userEvent.click(await within(folders()).findByRole('button', { name: /Clients/ }))
    await open(meeting)

    await userEvent.click(within(folders()).getByRole('button', { name: 'Rename…' }))
    const name = screen.getByRole('textbox', { name: 'Folder name' })
    expect(name).toHaveValue('Clients')
    await userEvent.clear(name)
    await userEvent.type(name, 'Customers{Enter}')

    expect(await within(folders()).findByRole('button', { name: /Customers\s*1/ })).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Folder' })).toHaveDisplayValue('Customers')
  })

  test('Escape leaves a Folder name unchanged', async () => {
    api.saveFolder('Clients')
    render(<HistoryWindow />)
    await userEvent.click(await within(folders()).findByRole('button', { name: /Clients/ }))

    await userEvent.click(within(folders()).getByRole('button', { name: 'Rename…' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Folder name' }), ' 2{Escape}')

    expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument()
    expect(folderButton(/Clients/)).toHaveTextContent(/^Clients0$/)
  })

  test('deletes a Folder after confirmation; its Meetings stay, in no Folder', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    api.save(aMeeting({ title: 'Renewal Acme', folder: clients }))
    render(<HistoryWindow />)
    await userEvent.click(await within(folders()).findByRole('button', { name: /Clients/ }))

    await userEvent.click(within(folders()).getByRole('button', { name: 'Delete…' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Delete the Folder “Clients”?' })
    expect(dialog).toHaveTextContent('Its 2 Meetings stay, in no Folder.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(folderButton(/Clients/)).toBeVisible()

    await userEvent.click(within(folders()).getByRole('button', { name: 'Delete…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete Folder' }))

    expect(await screen.findByRole('button', { name: /Renewal Acme/ })).toBeVisible()
    expect(within(folders()).queryByRole('button', { name: /Clients/ })).not.toBeInTheDocument()
    expect(folderButton('All Meetings')).toHaveAttribute('aria-pressed', 'true')
    expect(listed()).toEqual(['Renewal Acme', 'Kickoff Acme'])
  })

  test('shows why a Folder could not be deleted and keeps it', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)
    await userEvent.click(await within(folders()).findByRole('button', { name: /Clients/ }))
    api.foldersWillThrow(new Error('database is locked'))

    await userEvent.click(within(folders()).getByRole('button', { name: 'Delete…' }))
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Its 1 Meeting stay')
    await userEvent.click(screen.getByRole('button', { name: 'Delete Folder' }))

    expect(
      await screen.findByText('Could not delete this Folder: database is locked')
    ).toBeVisible()
    expect(folderButton(/Clients/)).toHaveAttribute('aria-pressed', 'true')
  })

  test('moves the open Meeting to a Folder, to another and out of it from its Folder menu', async () => {
    api.saveFolder('Clients')
    api.saveFolder('Hiring')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)
    await open(meeting)
    const menu = screen.getByRole('combobox', { name: 'Folder' })
    expect(menu).toHaveDisplayValue('No Folder')

    await userEvent.selectOptions(menu, 'Clients')
    expect(await within(folders()).findByRole('button', { name: /Clients\s*1/ })).toBeVisible()
    expect(menu).toHaveDisplayValue('Clients')

    await userEvent.selectOptions(menu, 'Hiring')
    expect(await within(folders()).findByRole('button', { name: /Hiring\s*1/ })).toBeVisible()
    expect(folderButton(/Clients/)).toHaveTextContent('0')

    await userEvent.selectOptions(menu, 'No Folder')
    expect(await within(folders()).findByRole('button', { name: /Hiring\s*0/ })).toBeVisible()
    expect(api.moves.map((m) => m.folderId)).toEqual(['folder-1', 'folder-2', null])
  })

  test('a Meeting moved out of the Folder shown leaves the list but stays open', async () => {
    const clients = api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)
    await userEvent.click(await within(folders()).findByRole('button', { name: /Clients/ }))
    await open(meeting)

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Folder' }), 'No Folder')

    expect(await screen.findByText('No Meetings in Clients yet.')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Kickoff Acme' })).toBeVisible()
  })

  test('shows why the engine refused to move the Meeting', async () => {
    api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)
    await open(meeting)
    api.foldersWillThrow(new Error('database is locked'))

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Folder' }), 'Clients')

    expect(await screen.findByText('Could not move this Meeting: database is locked')).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Folder' })).toHaveDisplayValue('No Folder')
  })

  test('moves a Meeting dragged from the list onto a Folder or onto “No Folder”', async () => {
    api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)

    await drag(await screen.findByRole('button', { name: /Kickoff Acme/ }), folderButton(/Clients/))
    expect(await within(folders()).findByRole('button', { name: /Clients\s*1/ })).toBeVisible()

    await drag(screen.getByRole('button', { name: /Kickoff Acme/ }), folderButton('No Folder'))
    expect(await within(folders()).findByRole('button', { name: /Clients\s*0/ })).toBeVisible()
    expect(api.moves).toEqual([
      { meetingId: meeting.id, folderId: 'folder-1' },
      { meetingId: meeting.id, folderId: null }
    ])
  })

  test('ignores drops of anything but a Meeting, and on “All Meetings”', async () => {
    api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme' }))
    render(<HistoryWindow />)
    const clients = await within(folders()).findByRole('button', { name: /Clients/ })

    const file = dataTransfer({ Files: '' })
    expect(fireEvent.dragOver(clients, { dataTransfer: file })).toBe(true)
    fireEvent.drop(clients, { dataTransfer: file })
    await drag(screen.getByRole('button', { name: /Kickoff Acme/ }), folderButton('All Meetings'))

    expect(api.moves).toEqual([])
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
    await userEvent.click(await within(folders()).findByRole('button', { name: /Clients/ }))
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

    // Switching Folders searches again, in the new one.
    await userEvent.click(folderButton('No Folder'))
    expect(await within(results).findByText('Hiring sync')).toBeVisible()
    expect(searchbox).toHaveAttribute('placeholder', 'Search Meetings in no Folder')

    await userEvent.click(folderButton('All Meetings'))
    await within(results).findByText('Kickoff Acme')
    expect(within(results).getAllByRole('listitem')).toHaveLength(2)
    expect(api.searchScopes.at(-1)).toBeUndefined()
  })

  test('keeps interrupted Meetings in view whatever the Folder shown', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Cut short', stage: 'interrupted', failureReason: 'crash' }))
    render(<HistoryWindow />)
    await userEvent.click(await within(folders()).findByRole('button', { name: /Clients/ }))

    expect(await screen.findByText('No Meetings in Clients yet.')).toBeVisible()
    expect(screen.getByText(/Cut short/)).toBeVisible()
    expect(clients.name).toBe('Clients')
  })

  test('says when every Meeting is in a Folder', async () => {
    const clients = api.saveFolder('Clients')
    api.save(aMeeting({ title: 'Kickoff Acme', folder: clients }))
    render(<HistoryWindow />)

    await userEvent.click(await within(folders()).findByRole('button', { name: 'No Folder' }))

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
