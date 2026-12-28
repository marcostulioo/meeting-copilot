import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { MeetingDetail, Segment } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, aSegmentHit, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})
afterEach(() => {
  vi.restoreAllMocks()
  delete (navigator as { clipboard?: Clipboard }).clipboard
})

/** A clipboard whose writeText the test controls (jsdom has none). */
function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
}

const segment = (id: number, startMs: number, text: string): Segment => ({
  id,
  channel: null,
  speaker: 'Ana',
  startMs,
  endMs: startMs + 4_000,
  text
})

const planning = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({
    title: 'Sprint planning',
    finalTranscript: [
      segment(1, 0, 'Bom dia a todos.'),
      segment(2, 83_000, 'Precisamos fechar o orçamento do trimestre.')
    ],
    ...overrides
  })

async function launch(): Promise<void> {
  render(<HistoryWindow />)
  await waitFor(() => expect(document.querySelector('.meeting-list, .empty-list')).not.toBeNull())
}

/** View › Command Bar… (Cmd+K): the app menu sends the window a command. */
async function openBar(): Promise<HTMLElement> {
  act(() => api.command('command-bar'))
  return screen.findByRole('dialog', { name: 'Command bar' })
}

const field = (): HTMLElement =>
  screen.getByRole('combobox', { name: 'Find Meetings, Folders and commands' })
const options = (): string[] => screen.queryAllByRole('option').map((o) => o.textContent!)
const option = (name: string | RegExp): HTMLElement => screen.getByRole('option', { name })
const picked = (): string => screen.getByRole('option', { selected: true }).textContent!
const group = (name: string): HTMLElement => screen.getByRole('group', { name })
const layout = (): HTMLElement => document.querySelector('.layout') as HTMLElement

describe('opening and closing the command bar', () => {
  test('Cmd+K opens a modal dialog with the focus in its field and the window behind inert', async () => {
    await launch()

    const bar = await openBar()

    expect(bar).toHaveAttribute('aria-modal', 'true')
    expect(field()).toHaveFocus()
    expect(field()).toHaveAttribute('aria-expanded', 'true')
    expect(layout()).toHaveAttribute('inert')
  })

  test('Escape closes it and gives the focus back to where it was', async () => {
    api.save(planning())
    await launch()
    const row = screen.getByRole('button', { name: /Sprint planning/ })
    row.focus()

    await openBar()
    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(layout()).not.toHaveAttribute('inert')
    expect(row).toHaveFocus()
  })

  test('Tab keeps the focus in the field: the dialog traps it', async () => {
    await launch()
    await openBar()

    await userEvent.tab()
    expect(field()).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(field()).toHaveFocus()
  })

  test('Cmd+K again closes it; a click outside the panel closes it too', async () => {
    await launch()
    await openBar()
    act(() => api.command('command-bar'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const bar = await openBar()
    await userEvent.click(bar)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.click(document.querySelector('.command-bar-backdrop')!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('another app menu command closes it before it runs', async () => {
    await launch()
    await openBar()

    act(() => api.command('find'))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Search Meetings' })).toHaveFocus()
  })
})

describe('what the command bar lists', () => {
  test('before anything is typed: recent Meetings, the Folders and the commands with their shortcuts', async () => {
    const team = api.saveFolder('Engenharia')
    api.save(planning({ folder: team }))
    await launch()
    await openBar()

    expect(within(group('Recent Meetings')).getAllByRole('option')[0]).toHaveTextContent(
      'Sprint planning'
    )
    expect(within(group('Folders')).getByRole('option')).toHaveTextContent('Engenharia1 Meeting')
    const commands = within(group('Commands'))
    expect(commands.getByRole('option', { name: /New Folder/ })).toHaveTextContent('⇧⌘N')
    expect(commands.getByRole('option', { name: /New Folder/ })).toHaveAttribute(
      'aria-keyshortcuts',
      'Shift+Meta+N'
    )
    expect(commands.getByRole('option', { name: /Settings…/ })).toHaveTextContent('⌘,')
    // Nothing about a Meeting while none is shown.
    expect(commands.queryByRole('option', { name: /Show Transcript/ })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/results$/)
  })

  test('typing searches every Meeting by words and meaning, one row per Meeting', async () => {
    const team = api.saveFolder('Engenharia')
    const meeting = api.save(planning())
    const other = api.save(aMeeting({ title: 'Retro', folder: team }))
    api.searchFinds('orça', [
      aSegmentHit(meeting, 2, [{ text: 'orçamento', matched: true }]),
      aSegmentHit(meeting, 1, [{ text: 'bom dia', matched: false }]),
      { ...aSegmentHit(other, 0, [{ text: 'custos', matched: false }]), byMeaning: true }
    ])
    await launch()
    // Inside a Folder, the bar still searches all Meetings.
    await userEvent.click(screen.getByRole('button', { name: /Engenharia/ }))
    await openBar()

    await userEvent.type(field(), 'orça')

    const meetings = within(await screen.findByRole('group', { name: 'Meetings' }))
    await waitFor(() => expect(meetings.getAllByRole('option')).toHaveLength(2))
    expect(meetings.getAllByRole('option')[0]).toHaveTextContent(/Sprint planning.*at 1:23/)
    expect(meetings.getAllByRole('option')[1]).toHaveTextContent(/Retro.*similar meaning/)
    expect(api.searchScopes.at(-1)).toBeUndefined()
    expect(options().at(-1)).toBe('Ask “orça”')
  })

  test('Folders and commands are found by their names, accents and case aside', async () => {
    api.saveFolder('Reuniões')
    await launch()
    await openBar()

    await userEvent.type(field(), 'REUNIO')

    expect(options()).toEqual(['Reuniões0 Meetings', 'Ask “REUNIO”'])
  })

  test('when the search fails it says so, and still offers to Ask', async () => {
    await launch()
    await openBar()
    api.searchWillThrow(new Error('index busy'))

    await userEvent.type(field(), 'zzz')

    expect(await screen.findByText('Search failed: index busy')).toBeInTheDocument()
    expect(options()).toEqual(['Ask “zzz”'])
    expect(screen.getByRole('status')).toHaveTextContent('1 result')
  })
})

describe('moving and running', () => {
  test('Up and Down move the picked row and wrap; Cmd+Up/Down go to the ends', async () => {
    api.save(planning())
    await launch()
    await openBar()
    const count = options().length

    expect(picked()).toMatch(/Sprint planning/)
    expect(field()).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { selected: true }).id
    )
    await userEvent.keyboard('{ArrowDown}')
    expect(picked()).toBe(options()[1])
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(picked()).toBe(options()[count - 1])
    await userEvent.keyboard('{Meta>}{ArrowUp}{/Meta}')
    expect(picked()).toBe(options()[0])
    await userEvent.keyboard('{Meta>}{ArrowDown}{/Meta}')
    expect(picked()).toBe(options()[count - 1])
  })

  test('the pointer picks a row; a click runs it and the field keeps the focus until then', async () => {
    api.saveFolder('Clientes')
    await launch()
    await openBar()

    await userEvent.hover(option(/Clientes/))
    expect(picked()).toMatch(/Clientes/)
    await userEvent.click(option(/Clientes/))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Clientes' })).toBeInTheDocument()
  })

  test('Return on a hit opens the Meeting at that moment of its Transcript', async () => {
    const meeting = api.save(planning())
    api.searchFinds('orça', [aSegmentHit(meeting, 2, [{ text: 'orçamento', matched: true }])])
    await launch()
    await openBar()

    await userEvent.type(field(), 'orça')
    await screen.findByRole('group', { name: 'Meetings' })
    await userEvent.keyboard('{Enter}')

    await screen.findByRole('heading', { level: 2, name: 'Sprint planning' })
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Transcript')
    await waitFor(() =>
      expect(document.querySelector('.transcript [aria-current="true"]')).toHaveTextContent(
        'orçamento'
      )
    )
  })

  test('Return on a recent Meeting opens it', async () => {
    api.save(planning())
    await launch()
    await openBar()

    await userEvent.keyboard('{Enter}')

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Sprint planning' })
    ).toBeInTheDocument()
  })

  test('Ask “…” asks what was typed as a Question', async () => {
    await launch()
    await openBar()

    await userEvent.type(field(), 'o que decidimos?')
    await userEvent.click(option('Ask “o que decidimos?”'))

    expect(api.questions).toEqual([{ question: 'o que decidimos?', scope: undefined }])
    expect(await screen.findByText('o que decidimos?')).toBeInTheDocument()
  })

  test('a typed query is not run as a Meeting while composing (an input method)', async () => {
    api.save(planning())
    await launch()
    await openBar()

    act(() => {
      field().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true })
      )
    })

    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('the commands', () => {
  async function run(name: string | RegExp): Promise<void> {
    await openBar()
    await userEvent.click(option(name))
  }

  async function openMeeting(meeting: MeetingDetail): Promise<void> {
    await userEvent.click(screen.getByRole('button', { name: new RegExp(meeting.title!) }))
    await screen.findByRole('heading', { level: 2, name: meeting.title! })
  }

  test('Show Summary, Notes and Transcript switch the tab of the Meeting shown', async () => {
    const meeting = api.save(planning())
    await launch()
    await openMeeting(meeting)

    await run(/Show Transcript/)
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Transcript')
    await run(/Show Notes/)
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Notes')
    await run(/Show Summary/)
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Summary')
  })

  test('Copy Meeting as Context copies the Meeting shown, only once it is ready', async () => {
    const meeting = api.save(planning())
    const busy = api.save(aMeeting({ title: 'Ainda transcrevendo', stage: 'transcribing' }))
    await launch()
    await openMeeting(busy)
    await openBar()
    expect(screen.queryByRole('option', { name: /Copy Meeting as Context/ })).toBeNull()
    await userEvent.keyboard('{Escape}')
    // Nor from the app menu (Shift+Cmd+C).
    act(() => api.command('copy-meeting-as-context'))
    expect(api.contextCopies).toEqual([])

    await openMeeting(meeting)
    await run(/Copy Meeting as Context/)

    expect(api.contextCopies).toEqual([[meeting.id]])
    expect(await screen.findByText(/Copied as context/)).toBeInTheDocument()
  })

  test('Shift+Cmd+C (app menu) copies the Meeting shown as context', async () => {
    const meeting = api.save(planning())
    await launch()
    await openMeeting(meeting)

    act(() => api.command('copy-meeting-as-context'))

    await waitFor(() => expect(api.contextCopies).toEqual([[meeting.id]]))
  })

  test('Copy Link to Meeting puts its meetingcopilot:// link on the clipboard', async () => {
    const writeText = vi.fn(async (_text: string) => {})
    stubClipboard(writeText)
    const meeting = api.save(planning())
    await launch()
    await openMeeting(meeting)

    await run(/Copy Link to Meeting/)

    expect(writeText).toHaveBeenCalledWith(`meetingcopilot://meeting/${meeting.id}`)
    expect(await screen.findByText('Link copied')).toBeInTheDocument()
  })

  test('a link that cannot be copied says why', async () => {
    stubClipboard(async () => {
      throw new Error('not allowed')
    })
    const meeting = api.save(planning())
    await launch()
    await openMeeting(meeting)

    await run(/Copy Link to Meeting/)

    expect(await screen.findByText('Could not copy the link: not allowed')).toBeInTheDocument()
  })

  test('New Folder opens the name field in the sidebar', async () => {
    await launch()
    await run(/New Folder/)
    expect(screen.getByRole('textbox', { name: 'Folder name' })).toHaveFocus()
  })

  test('Import Audio… imports, Settings… opens Settings', async () => {
    const imported = aMeeting({ title: 'Entrevista' })
    api.importWillReturn({ imported: [imported] })
    await launch()
    await run(/Import Audio…/)
    expect(await screen.findByRole('heading', { level: 2, name: 'Entrevista' })).toBeInTheDocument()
    await run(/Settings…/)
    expect(api.openSettingsCount).toBe(1)
  })

  test('Show Trash, Show Recent, Ask a Question and Copy Meetings as Context… go there', async () => {
    api.save(planning())
    await launch()

    await run(/Show Trash/)
    expect(screen.getByRole('heading', { level: 1, name: 'Trash' })).toBeInTheDocument()
    await run(/Show Recent/)
    expect(screen.getByRole('heading', { level: 1, name: 'Recent' })).toBeInTheDocument()
    await run(/Ask a Question/)
    expect(screen.getByRole('button', { name: 'Ask', pressed: true })).toBeInTheDocument()
    await run(/Copy Meetings as Context…/)
    expect(screen.getByRole('checkbox', { name: 'Sprint planning' })).toBeInTheDocument()
  })
})

describe('keyboard navigation in the window', () => {
  test('Cmd+F focuses the search field, back from the Trash and out of picking Meetings to copy', async () => {
    api.save(planning())
    await launch()
    await userEvent.click(screen.getByRole('button', { name: /Trash/ }))

    act(() => api.command('find'))
    expect(screen.getByRole('searchbox', { name: 'Search Meetings' })).toHaveFocus()

    act(() => api.command('copy-as-context'))
    expect(screen.getByRole('searchbox', { name: 'Search Meetings' })).toBeDisabled()
    act(() => api.command('find'))
    expect(screen.getByRole('searchbox', { name: 'Search Meetings' })).toHaveFocus()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  test('Down goes from the search field through the Meetings, Up back; Return opens', async () => {
    api.save(planning({ createdAt: '2026-12-20T10:00:00.000Z' }))
    api.save(aMeeting({ title: 'Retro', createdAt: '2026-12-21T10:00:00.000Z' }))
    await launch()
    const search = screen.getByRole('searchbox', { name: 'Search Meetings' })
    const rows = screen.getAllByRole('button', { name: /Sprint planning|Retro/ })
    search.focus()

    await userEvent.keyboard('{ArrowDown}')
    expect(rows[0]).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(rows[1]).toHaveFocus()
    // The last row: Down stays.
    await userEvent.keyboard('{ArrowDown}')
    expect(rows[1]).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    expect(search).toHaveFocus()
    // Up from the field goes nowhere; a modifier leaves the keys alone.
    await userEvent.keyboard('{ArrowUp}')
    expect(search).toHaveFocus()
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}')
    expect(search).toHaveFocus()

    await userEvent.keyboard('{ArrowDown}{Enter}')
    const title = rows[0].querySelector('.meeting-title')!.textContent!
    expect(await screen.findByRole('heading', { level: 2, name: title })).toBeInTheDocument()
  })

  test('the search results move the same way', async () => {
    const meeting = api.save(planning())
    api.searchFinds('orça', [aSegmentHit(meeting, 2, [{ text: 'orçamento', matched: true }])])
    await launch()
    const search = screen.getByRole('searchbox', { name: 'Search Meetings' })

    await userEvent.type(search, 'orça')
    const results = await screen.findByRole('list', { name: 'Search results' })
    await userEvent.keyboard('{ArrowDown}')

    expect(within(results).getByRole('button')).toHaveFocus()
  })
})
