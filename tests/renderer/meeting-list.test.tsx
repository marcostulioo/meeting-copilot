import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Segment, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { PANES } from '../../src/renderer/src/pane-widths'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
  localStorage.clear()
})
afterEach(() => {
  vi.useRealTimers()
})

const list = (): HTMLElement => screen.getByRole('list', { name: 'Meetings' })
const row = (title: RegExp): Promise<HTMLElement> => screen.findByRole('button', { name: title })

const summary = (items: Partial<Summary>): Summary => ({
  decisions: [],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-01T10:00:00.000Z',
  template: 'default',
  stale: false,
  ...items
})

const said = (id: number, speaker: string | null, startMs: number): Segment => ({
  id,
  channel: null,
  speaker,
  startMs,
  endMs: startMs + 1_000,
  text: '…'
})

describe('the Meeting list', () => {
  test('groups Meetings by local day: Today, Yesterday, This week, then by month', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 28, 15, 0))
    const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).toISOString()
    api.save(aMeeting({ title: 'Standup', createdAt: at(28) }))
    api.save(aMeeting({ title: 'Retro', createdAt: at(27, 17) }))
    api.save(aMeeting({ title: 'Planning', createdAt: at(24) }))
    api.save(aMeeting({ title: 'Kickoff', createdAt: at(2) }))
    api.save(aMeeting({ title: 'Old one', createdAt: new Date(2026, 9, 5).toISOString() }))
    render(<HistoryWindow />)
    await row(/Standup/)

    const headings = within(list())
      .getAllByRole('heading')
      .map((h) => h.textContent)
    expect(headings).toEqual([
      'Today',
      'Yesterday',
      'This week',
      expect.any(String),
      expect.any(String)
    ])
    // Each group's Meetings follow its heading.
    const order = [...list().querySelectorAll('h2, .meeting-title')].map((e) => e.textContent)
    expect(order).toEqual([
      'Today',
      'Standup',
      'Yesterday',
      'Retro',
      'This week',
      'Planning',
      headings[3],
      'Kickoff',
      headings[4],
      'Old one'
    ])
    expect(headings[3]).not.toBe(headings[4])
  })

  test('previews each Meeting by its first Decision, else the first item of its Summary', async () => {
    api.save(
      aMeeting({
        title: 'Planning',
        summary: summary({
          actionItems: [
            { text: 'Ana corrige', evidenceSegmentIds: [], owner: null, dueDate: null, done: false }
          ],
          decisions: [{ text: 'O bug do login é a prioridade', evidenceSegmentIds: [] }]
        })
      })
    )
    api.save(
      aMeeting({
        title: 'Sync',
        summary: summary({ openQuestions: [{ text: 'Quem paga?', evidenceSegmentIds: [] }] })
      })
    )
    api.save(aMeeting({ title: 'Raw' }))
    render(<HistoryWindow />)

    expect(await row(/Planning/)).toHaveTextContent('O bug do login é a prioridade')
    expect(await row(/Planning/)).not.toHaveTextContent('Ana corrige')
    expect(await row(/Sync/)).toHaveTextContent('Quem paga?')
    expect((await row(/Raw/)).querySelector('.meeting-preview')).toBeNull()
  })

  test('shows one dot per Speaker in the Speaker palette, “Me” in graphite', async () => {
    api.save(
      aMeeting({
        title: 'Call',
        finalTranscript: [
          said(1, 'Speaker 2', 0),
          said(2, 'Me', 1_000),
          said(3, 'Speaker 1', 2_000)
        ],
        speakers: [
          { label: 'Speaker 2', name: 'Ana' },
          { label: 'Speaker 1', name: 'Speaker 1' }
        ]
      })
    )
    api.save(aMeeting({ title: 'Silent' }))
    render(<HistoryWindow />)

    const dots = within(await row(/Call/)).getByRole('img', {
      name: 'Speakers: Ana, Me, Speaker 1'
    })
    expect(
      [...dots.querySelectorAll('.speaker-dot')].map((d) => d.getAttribute('data-speaker-colour'))
    ).toEqual(['1', 'me', '2'])
    expect(within(await row(/Silent/)).queryByRole('img')).not.toBeInTheDocument()
  })
})

describe('a Meeting’s context menu', () => {
  test('offers Rename, Move to Folder (the current one checked), Copy as Context and Delete', async () => {
    const clients = api.saveFolder('Clients')
    api.saveFolder('Hiring')
    api.save(aMeeting({ title: 'Kickoff', folder: clients }))
    api.save(aMeeting({ title: 'Live', stage: 'transcribing' }))
    render(<HistoryWindow />)

    fireEvent.contextMenu(await row(/Kickoff/))
    fireEvent.contextMenu(await row(/Live/))

    await waitFor(() => expect(api.contextMenus).toHaveLength(2))
    expect(api.contextMenus[0]).toEqual([
      { id: 'rename', label: 'Rename…', symbol: 'pencil' },
      {
        label: 'Move to Folder',
        symbol: 'folder',
        submenu: [
          { id: 'move:', label: 'No Folder', checked: false },
          { type: 'separator' },
          { id: 'move:folder-1', label: 'Clients', checked: true },
          { id: 'move:folder-2', label: 'Hiring', checked: false }
        ]
      },
      { id: 'copy-as-context', label: 'Copy as Context', enabled: true, symbol: 'doc.on.doc' },
      { type: 'separator' },
      { id: 'delete', label: 'Move to Trash', symbol: 'trash' }
    ])
    // A Meeting still being processed has nothing to copy yet, and can only be deleted now.
    expect(api.contextMenus[1][2]).toMatchObject({ enabled: false })
    expect(api.contextMenus[1][4]).toEqual({
      id: 'delete',
      label: 'Delete Now…',
      symbol: 'xmark.bin'
    })
    expect(api.contextMenus[1][1]).toMatchObject({
      submenu: [{ id: 'move:', label: 'No Folder', checked: true }, { type: 'separator' }, {}, {}]
    })
  })

  test('moves the Meeting to the Folder chosen, or out of it; the Folder it is in changes nothing', async () => {
    api.saveFolder('Clients')
    const meeting = api.save(aMeeting({ title: 'Kickoff' }))
    render(<HistoryWindow />)
    const folders = screen.getByRole('list', { name: 'Folders' })

    api.chooseFromMenu('move:folder-1')
    fireEvent.contextMenu(await row(/Kickoff/))
    expect(await within(folders).findByRole('button', { name: /Clients\s*1/ })).toBeVisible()

    api.chooseFromMenu('move:folder-1')
    fireEvent.contextMenu(await row(/Kickoff/))
    await waitFor(() => expect(api.contextMenus).toHaveLength(2))

    api.chooseFromMenu('move:')
    fireEvent.contextMenu(await row(/Kickoff/))
    expect(await within(folders).findByRole('button', { name: /Clients\s*0/ })).toBeVisible()
    expect(api.moves).toEqual([
      { meetingId: meeting.id, folderId: 'folder-1' },
      { meetingId: meeting.id, folderId: null }
    ])
  })

  test('renames the Meeting in its row; Escape leaves the title as it was', async () => {
    const meeting = api.save(aMeeting({ title: 'Kickoff' }))
    render(<HistoryWindow />)

    api.chooseFromMenu('rename')
    fireEvent.contextMenu(await row(/Kickoff/))
    let title = await screen.findByRole('textbox', { name: 'Meeting title' })
    expect(title).toHaveValue('Kickoff')
    expect(title).toHaveFocus()
    await userEvent.type(title, ' 2{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Meeting title' })).not.toBeInTheDocument()
    expect(await row(/^Kickoff/)).toBeVisible()

    api.chooseFromMenu('rename')
    fireEvent.contextMenu(await row(/Kickoff/))
    title = await screen.findByRole('textbox', { name: 'Meeting title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'Kickoff Acme{Enter}')

    expect(await row(/Kickoff Acme/)).toBeVisible()
    expect((await api.getMeeting(meeting.id))?.title).toBe('Kickoff Acme')
  })

  test('shows why the engine refused a title and keeps the field; leaving it gives up', async () => {
    api.save(aMeeting({ title: 'Kickoff' }))
    render(<HistoryWindow />)
    api.renameWillThrow(new Error('The title cannot be blank'))

    api.chooseFromMenu('rename')
    fireEvent.contextMenu(await row(/Kickoff/))
    const title = await screen.findByRole('textbox', { name: 'Meeting title' })
    await userEvent.clear(title)
    await userEvent.type(title, '{Enter}')

    expect(await screen.findByText('The title cannot be blank')).toBeVisible()
    expect(title).toBeVisible()
    act(() => title.blur())
    expect(screen.queryByRole('textbox', { name: 'Meeting title' })).not.toBeInTheDocument()
  })

  test('copies the Meeting as context and says how it fit', async () => {
    const meeting = api.save(aMeeting({ title: 'Kickoff' }))
    api.contextWillBe({ tokenEstimate: 9_000, trimmedMeetings: 0, tokenBudget: 150_000 })
    render(<HistoryWindow />)

    api.chooseFromMenu('copy-as-context')
    fireEvent.contextMenu(await row(/Kickoff/))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Copied as context (about 9,000 tokens)'
    )
    expect(api.contextCopies).toEqual([[meeting.id]])
  })

  test('says why it could not copy', async () => {
    api.save(aMeeting({ title: 'Kickoff' }))
    api.contextCopyWillThrow(new Error('Meeting not found: x'))
    render(<HistoryWindow />)

    api.chooseFromMenu('copy-as-context')
    fireEvent.contextMenu(await row(/Kickoff/))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not copy: Meeting not found: x'
    )
  })

  test('Move to Trash takes the Meeting off the list at once, with no confirmation', async () => {
    const doomed = api.save(aMeeting({ title: 'Old standup' }))
    api.save(aMeeting({ title: 'Planning' }))
    render(<HistoryWindow />)
    await userEvent.click(await row(/Old standup/))
    await screen.findByRole('heading', { name: 'Old standup' })

    api.chooseFromMenu('delete')
    fireEvent.contextMenu(await row(/Old standup/))

    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Old standup/ })).not.toBeInTheDocument()
    expect(await row(/Planning/)).toBeVisible()
    expect(api.confirmations).toEqual([])
    expect(api.trashed).toEqual([doomed.id])
    expect(await screen.findByRole('status')).toHaveTextContent('Moved “Old standup” to the Trash.')
  })

  test('says why the Meeting could not be moved to the Trash', async () => {
    api.save(aMeeting({ title: 'Old standup' }))
    api.trashWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)

    api.chooseFromMenu('delete')
    fireEvent.contextMenu(await row(/Old standup/))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not move “Old standup” to the Trash: database is locked'
    )
    expect(await row(/Old standup/)).toBeVisible()
  })

  test('a Meeting being processed is deleted now, after a confirmation sheet', async () => {
    const busy = api.save(aMeeting({ title: 'Big file', stage: 'transcribing' }))
    render(<HistoryWindow />)

    api.confirmWill(false)
    api.chooseFromMenu('delete')
    fireEvent.contextMenu(await row(/Big file/))
    await waitFor(() => expect(api.confirmations).toHaveLength(1))
    expect(api.confirmations[0]).toEqual({
      message: 'Delete “Big file” now?',
      detail:
        'A Meeting being recorded or processed cannot go to the Trash. It is deleted for good, with its transcript and everything produced from it. This cannot be undone.',
      confirm: 'Delete Now'
    })
    expect(await api.getMeeting(busy.id)).toBeDefined()

    api.confirmWill(true)
    api.chooseFromMenu('delete')
    fireEvent.contextMenu(await row(/Big file/))

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Big file/ })).not.toBeInTheDocument()
    )
    expect(api.trashed).toEqual([])
  })

  test('says why a Meeting being processed could not be deleted', async () => {
    api.save(aMeeting({ title: 'Big file', stage: 'transcribing' }))
    api.deleteWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)

    api.chooseFromMenu('delete')
    fireEvent.contextMenu(await row(/Big file/))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not delete “Big file”: database is locked'
    )
  })

  test('a dismissed menu does nothing', async () => {
    api.save(aMeeting({ title: 'Kickoff' }))
    render(<HistoryWindow />)

    fireEvent.contextMenu(await row(/Kickoff/))

    await waitFor(() => expect(api.contextMenus).toHaveLength(1))
    expect(api.moves).toEqual([])
    expect(api.confirmations).toEqual([])
    expect(screen.queryByRole('textbox', { name: 'Meeting title' })).not.toBeInTheDocument()
  })
})

describe('the app menu', () => {
  test('File › Import Audio… imports and opens the first imported Meeting', async () => {
    api.save(aMeeting({ title: 'Standup' }))
    render(<HistoryWindow />)
    await row(/Standup/)
    api.importWillReturn({ imported: [aMeeting({ title: 'Planning', stage: 'transcribing' })] })

    act(() => api.command('import-audio'))

    expect(await screen.findByRole('heading', { name: 'Planning' })).toBeVisible()
    expect(await row(/Planning/)).toBeVisible()
  })

  test('File › Copy as Context… starts ticking Meetings', async () => {
    api.save(aMeeting({ title: 'Standup' }))
    render(<HistoryWindow />)
    await row(/Standup/)

    act(() => api.command('copy-as-context'))

    expect(await screen.findByRole('checkbox', { name: 'Standup' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Copy as context…' })).not.toBeInTheDocument()
  })

  test('stops listening when the window closes', async () => {
    const { unmount } = render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)
    unmount()

    expect(() => api.command('import-audio')).not.toThrow()
  })
})

describe('pane dividers', () => {
  const divider = (name: string): HTMLElement => screen.getByRole('separator', { name })
  const width = (name: string): number => Number(divider(name).getAttribute('aria-valuenow'))

  test('resize the sidebar and the list with the arrow keys, within their limits, and remember them', async () => {
    const { unmount } = render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)
    expect(width('Resize the sidebar')).toBe(PANES.sidebar.initial)
    expect(width('Resize the Meeting list')).toBe(PANES.list.initial)

    divider('Resize the sidebar').focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(width('Resize the sidebar')).toBe(PANES.sidebar.initial + 32)
    divider('Resize the Meeting list').focus()
    for (let i = 0; i < 20; i++) await userEvent.keyboard('{ArrowLeft}')
    expect(width('Resize the Meeting list')).toBe(PANES.list.min)
    expect(divider('Resize the Meeting list')).toHaveAttribute(
      'aria-valuemin',
      String(PANES.list.min)
    )
    await userEvent.keyboard('{Enter}')
    expect(width('Resize the Meeting list')).toBe(PANES.list.min)

    unmount()
    render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)
    expect(width('Resize the sidebar')).toBe(PANES.sidebar.initial + 32)
    expect(width('Resize the Meeting list')).toBe(PANES.list.min)
  })

  test('resize a pane by dragging its divider, saving the width when the drag ends', async () => {
    render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)
    const sidebar = divider('Resize the sidebar')

    fireEvent.pointerMove(sidebar, { clientX: 400, pointerId: 1 })
    expect(width('Resize the sidebar')).toBe(PANES.sidebar.initial)

    fireEvent.pointerDown(sidebar, { clientX: 220, pointerId: 1 })
    fireEvent.pointerMove(sidebar, { clientX: 260, pointerId: 1 })
    expect(width('Resize the sidebar')).toBe(PANES.sidebar.initial + 40)
    expect(localStorage.getItem('meeting-copilot.history.panes')).toBeNull()

    fireEvent.pointerUp(sidebar, { clientX: 260, pointerId: 1 })
    expect(JSON.parse(localStorage.getItem('meeting-copilot.history.panes')!)).toEqual({
      sidebar: PANES.sidebar.initial + 40,
      list: PANES.list.initial
    })
    fireEvent.pointerUp(sidebar, { clientX: 300, pointerId: 1 })
    expect(width('Resize the sidebar')).toBe(PANES.sidebar.initial + 40)
  })

  test('give way to the detail when the window narrows, and ignore unreadable saved widths', async () => {
    localStorage.setItem('meeting-copilot.history.panes', '{"sidebar":"wide"')
    render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)
    expect(width('Resize the sidebar')).toBe(PANES.sidebar.initial)

    const innerWidth = window.innerWidth
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 })
      act(() => void window.dispatchEvent(new Event('resize')))
      expect(width('Resize the sidebar') + width('Resize the Meeting list')).toBe(
        800 - PANES.detailMin
      )
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth })
    }
  })
})
