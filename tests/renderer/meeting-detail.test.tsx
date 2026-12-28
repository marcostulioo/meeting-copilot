import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Segment, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { MeetingView, type Highlight } from '../../src/renderer/src/MeetingView'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
let scrolledTo: Element[]
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
  scrolledTo = []
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this)
  }
})
afterEach(() => {
  delete (Element.prototype as Partial<Element>).scrollIntoView
})

const segment = (
  id: number,
  speaker: string | null,
  startMs: number,
  text: string,
  channel: Segment['channel'] = null
): Segment => ({ id, channel, speaker, startMs, endMs: startMs + 4_000, text })

const transcript: Segment[] = [
  segment(11, 'Ana', 0, 'Bom dia, vamos falar do lançamento.'),
  segment(12, 'Ana', 4_000, 'Decidimos lançar na sexta.'),
  segment(13, 'Bruno', 9_000, 'Eu preparo o release notes até quinta.'),
  segment(14, 'Ana', 14_000, 'Confirmado, sexta então.'),
  segment(15, 'Bruno', 65_000, 'O suporte estará pronto?')
]

const summary: Summary = {
  decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [12, 14] }],
  actionItems: [
    {
      text: 'Preparar o release notes',
      owner: 'Bruno',
      dueDate: 'quinta',
      evidenceSegmentIds: [13],
      done: false
    }
  ],
  openQuestions: [{ text: 'O suporte estará pronto?', evidenceSegmentIds: [15, 99] }],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false
}

const launch = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({ title: 'Lançamento', finalTranscript: transcript, summary, ...overrides })

async function open(meeting: MeetingDetail): Promise<MeetingDetail> {
  api.save(meeting)
  render(<HistoryWindow />)
  const title = meeting.title ?? 'Untitled Meeting'
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(title) }))
  await screen.findByRole('heading', { level: 2, name: title })
  return meeting
}

const tab = (name: string): HTMLElement => screen.getByRole('tab', { name })
const selectedTab = (): string => screen.getByRole('tab', { selected: true }).textContent!
const panel = (): HTMLElement => screen.getByRole('tabpanel')
const toolbar = (): HTMLElement => document.querySelector('.detail-toolbar') as HTMLElement
const highlighted = (): string[] =>
  [...document.querySelectorAll('.transcript [aria-current="true"]')].map((s) => s.textContent!)
/** View › Summary, Notes or Transcript (Cmd+1…3): the app menu sends the window a command. */
const pressCmd = (key: '1' | '2' | '3'): void =>
  api.command((['show-summary', 'show-notes', 'show-transcript'] as const)[Number(key) - 1])

describe('the detail header', () => {
  test('shows the title as a Large Title, then the date, duration, Folder and Speakers', async () => {
    const team = api.saveFolder('Engenharia')
    await open(launch({ durationMs: 119_000, folder: team }))

    expect(screen.getByRole('heading', { level: 2, name: 'Lançamento' })).toHaveClass(
      'detail-title'
    )
    const header = within(document.querySelector('.detail-header') as HTMLElement)
    expect(header.getByText('1:59')).toBeInTheDocument()
    expect(header.getByRole('button', { name: 'Folder: Engenharia' })).toBeInTheDocument()
    const speakers = within(header.getByRole('list', { name: 'Speakers' }))
    expect(speakers.getAllByRole('button').map((b) => b.textContent)).toEqual(['Ana', 'Bruno'])
  })

  test('no longer has its own Delete…, Edit title or Folder menu: the toolbar and chips do that', async () => {
    await open(launch())

    expect(screen.queryByRole('button', { name: 'Delete…' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit title' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Folder' })).not.toBeInTheDocument()
  })

  test('double-clicking the title renames it in place', async () => {
    await open(launch())

    await userEvent.dblClick(screen.getByRole('heading', { level: 2, name: 'Lançamento' }))
    const field = screen.getByRole('textbox', { name: 'Title' })
    await userEvent.clear(field)
    await userEvent.type(field, 'Release{Enter}')

    expect(await screen.findByRole('heading', { level: 2, name: 'Release' })).toBeInTheDocument()
  })

  test('the Folder chip moves the Meeting with the native Folder menu', async () => {
    const clients = api.saveFolder('Clients')
    const meeting = await open(launch())

    api.chooseFromMenu(`move:${clients.id}`)
    await userEvent.click(screen.getByRole('button', { name: 'Folder: No Folder' }))

    expect(api.contextMenus.at(-1)).toEqual([
      { id: 'move:', label: 'No Folder', checked: true },
      { type: 'separator' },
      { id: `move:${clients.id}`, label: 'Clients', checked: false }
    ])
    expect(await screen.findByRole('button', { name: 'Folder: Clients' })).toBeInTheDocument()
    expect(api.moves).toEqual([{ meetingId: meeting.id, folderId: clients.id }])
  })

  test('the Folder chip moves nothing when the menu is dismissed or the same Folder picked', async () => {
    await open(launch())

    api.chooseFromMenu(null, 'move:')
    await userEvent.click(screen.getByRole('button', { name: 'Folder: No Folder' }))
    await userEvent.click(screen.getByRole('button', { name: 'Folder: No Folder' }))

    expect(api.moves).toEqual([])
  })
})

describe('the detail tabs', () => {
  test('are a tab list of Summary, Notes and Transcript, Summary first, one panel shown', async () => {
    await open(launch())

    const tabs = within(screen.getByRole('tablist', { name: 'Meeting' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['Summary', 'Notes', 'Transcript'])
    expect(selectedTab()).toBe('Summary')
    expect(panel()).toHaveAccessibleName('Summary')
    expect(within(panel()).getByRole('region', { name: 'Decisions' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'User Notes' })).not.toBeInTheDocument()
  })

  test('clicking a tab shows its panel; only the selected tab is in the Tab order', async () => {
    await open(launch())

    await userEvent.click(tab('Notes'))

    expect(selectedTab()).toBe('Notes')
    expect(within(panel()).getByRole('textbox', { name: 'User Notes' })).toBeInTheDocument()
    expect(tab('Notes')).toHaveAttribute('tabindex', '0')
    expect(tab('Summary')).toHaveAttribute('tabindex', '-1')
    expect(tab('Transcript')).toHaveAttribute('tabindex', '-1')
  })

  test('arrow keys, Home and End move between tabs and take the focus with them', async () => {
    await open(launch())
    tab('Summary').focus()

    await userEvent.keyboard('{ArrowRight}')
    expect(selectedTab()).toBe('Notes')
    expect(tab('Notes')).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(selectedTab()).toBe('Summary')
    await userEvent.keyboard('{ArrowLeft}')
    expect(selectedTab()).toBe('Transcript')
    await userEvent.keyboard('{Home}')
    expect(selectedTab()).toBe('Summary')
    await userEvent.keyboard('{End}')
    expect(selectedTab()).toBe('Transcript')
    expect(tab('Transcript')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(selectedTab()).toBe('Transcript')
  })

  test('Cmd+1, Cmd+2 and Cmd+3 (app menu commands) pick a tab from anywhere in the window', async () => {
    await open(launch())

    act(() => pressCmd('3'))
    expect(selectedTab()).toBe('Transcript')
    act(() => pressCmd('2'))
    expect(selectedTab()).toBe('Notes')
    act(() => pressCmd('1'))
    expect(selectedTab()).toBe('Summary')
    // The menu has the keys: the page itself no longer listens for them, so nothing runs twice.
    act(() => void fireEvent.keyDown(window, { key: '2', metaKey: true }))
    expect(selectedTab()).toBe('Summary')
  })

  test('Cmd+1…3 and Shift+Cmd+C do nothing while no Meeting is shown', async () => {
    api.save(launch())
    render(<HistoryWindow />)
    await screen.findByRole('button', { name: /Lançamento/ })

    expect(() => act(() => pressCmd('3'))).not.toThrow()
    act(() => api.command('copy-meeting-as-context'))
    expect(api.contextCopies).toEqual([])
  })

  test('Cmd+number while typing the notes moves the focus to the new tab, not into a hidden panel', async () => {
    await open(launch())
    await userEvent.click(tab('Notes'))
    await userEvent.click(screen.getByRole('textbox', { name: 'User Notes' }))

    act(() => pressCmd('3'))

    expect(tab('Transcript')).toHaveFocus()
  })

  test('the tab picked stays when another Meeting is opened, and after the window reloads', async () => {
    api.save(launch({ title: 'Outra' }))
    await open(launch())

    await userEvent.click(tab('Transcript'))
    await userEvent.click(screen.getByRole('button', { name: /Outra/ }))
    await screen.findByRole('heading', { level: 2, name: 'Outra' })
    expect(selectedTab()).toBe('Transcript')

    // A reload: the page starts again, the window's sessionStorage stays.
    cleanup()
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Outra/ }))
    await screen.findByRole('heading', { level: 2, name: 'Outra' })
    expect(selectedTab()).toBe('Transcript')
  })

  test('typed notes survive switching tabs', async () => {
    await open(launch())
    await userEvent.click(tab('Notes'))
    await userEvent.type(screen.getByRole('textbox', { name: 'User Notes' }), 'Falar com o suporte')

    await userEvent.click(tab('Summary'))
    await userEvent.click(tab('Notes'))

    expect(screen.getByRole('textbox', { name: 'User Notes' })).toHaveValue('Falar com o suporte')
  })
})

describe('the Summary tab', () => {
  test('lists Decisions, Action Items with owner chips and due dates, and Open Questions', async () => {
    await open(launch())

    const decisions = within(screen.getByRole('region', { name: 'Decisions' }))
    expect(decisions.getByText('Lançar na sexta')).toBeInTheDocument()
    const actionItems = within(screen.getByRole('region', { name: 'Action Items' }))
    expect(actionItems.getByText('Bruno', { selector: '.owner' })).toHaveAttribute(
      'data-speaker-colour',
      '2'
    )
    expect(actionItems.getByText('Due quinta')).toBeInTheDocument()
    const questions = within(screen.getByRole('region', { name: 'Open Questions' }))
    expect(questions.getByText('O suporte estará pronto?')).toBeInTheDocument()
  })

  test('each claim shows when it was said: its first cited Segment and how many more', async () => {
    await open(launch())

    const decision = within(screen.getByRole('region', { name: 'Decisions' }))
    const time = decision.getByRole('button', { name: 'Show in the Transcript: 0:04, 0:14' })
    expect(time).toHaveTextContent('0:04+1')
    // Segment 99 is not in the transcript (transcribed again): only 1:05 is left.
    const question = within(screen.getByRole('region', { name: 'Open Questions' }))
    expect(question.getByRole('button', { name: 'Show in the Transcript: 1:05' })).toBeVisible()
  })

  test('a claim whose Segments the transcript no longer has shows no time', async () => {
    await open(
      launch({
        summary: { ...summary, decisions: [{ text: 'Sem fonte', evidenceSegmentIds: [99] }] }
      })
    )

    const decision = within(screen.getByRole('region', { name: 'Decisions' }))
    expect(decision.getByText('Sem fonte')).toBeInTheDocument()
    expect(decision.queryByRole('button')).not.toBeInTheDocument()
  })

  test('hovering a time opens a popover with the cited Segments: text, Speaker and time', async () => {
    await open(launch())
    const time = screen.getByRole('button', { name: 'Show in the Transcript: 0:04, 0:14' })

    await userEvent.hover(time)

    const popover = screen.getByRole('tooltip')
    expect(time).toHaveAccessibleDescription(/Decidimos lançar na sexta/)
    const cited = within(popover).getAllByRole('listitem')
    expect(cited.map((li) => li.textContent)).toEqual([
      'Ana0:04Decidimos lançar na sexta.',
      'Ana0:14Confirmado, sexta então.'
    ])
    expect(cited[0]).toHaveAttribute('data-speaker-colour', '1')

    await userEvent.unhover(time)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  test('works for every kind of claim, and names an unknown voice', async () => {
    await open(
      launch({
        finalTranscript: [...transcript, segment(16, null, 70_000, 'Hum, talvez.')],
        summary: { ...summary, openQuestions: [{ text: 'Talvez?', evidenceSegmentIds: [16] }] }
      })
    )

    const actionItem = screen.getByRole('button', { name: 'Show in the Transcript: 0:09' })
    await userEvent.hover(actionItem)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Bruno0:09Eu preparo o release notes')
    await userEvent.unhover(actionItem)
    await userEvent.hover(screen.getByRole('button', { name: 'Show in the Transcript: 1:10' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Unknown Speaker1:10Hum, talvez.')
  })

  test('the popover opens on keyboard focus too, and Escape or leaving closes it', async () => {
    await open(launch())
    const time = screen.getByRole('button', { name: 'Show in the Transcript: 0:09' })

    act(() => time.focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent('Eu preparo o release notes')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    act(() => time.blur())
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  test('says the source of the Summary', async () => {
    await open(launch())

    expect(
      screen.getByText(/Generated by deepseek\/deepseek-v4.1-flash via OpenRouter/)
    ).toBeInTheDocument()
  })

  test('says when a ready Meeting has no Summary, or that it comes later', async () => {
    await open(launch({ summary: null }))
    expect(within(panel()).getByText('This Meeting has no Summary.')).toBeInTheDocument()
  })

  test('says the Summary comes later while the Meeting is transcribed', async () => {
    await open(launch({ summary: null, finalTranscript: [], stage: 'transcribing' }))

    expect(
      within(panel()).getByText('The Summary comes once the Final Transcript is ready.')
    ).toBeInTheDocument()
  })
})

describe('jumping to the evidence', () => {
  test('clicking a time shows the Transcript, highlights the cited Segments and focuses the first', async () => {
    await open(launch())

    await userEvent.click(
      screen.getByRole('button', { name: 'Show in the Transcript: 0:04, 0:14' })
    )

    expect(selectedTab()).toBe('Transcript')
    expect(highlighted()).toEqual(['Decidimos lançar na sexta.', 'Confirmado, sexta então.'])
    const first = screen.getByText('Decidimos lançar na sexta.')
    expect(scrolledTo).toEqual([first])
    expect(first).toHaveFocus()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  test('another jump moves the highlight; it stays when the Meeting is refreshed', async () => {
    const meeting = await open(launch())
    await userEvent.click(
      screen.getByRole('button', { name: 'Show in the Transcript: 0:04, 0:14' })
    )
    act(() => pressCmd('1'))

    await userEvent.click(screen.getByRole('button', { name: 'Show in the Transcript: 1:05' }))
    expect(highlighted()).toEqual(['O suporte estará pronto?'])

    api.save({ ...meeting, title: 'Lançamento 2' })
    act(() => api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'ready' }))
    await screen.findByRole('heading', { level: 2, name: 'Lançamento 2' })
    expect(highlighted()).toEqual(['O suporte estará pronto?'])
  })

  test('opening another Meeting starts with nothing highlighted', async () => {
    api.save(launch({ title: 'Outra' }))
    await open(launch())
    await userEvent.click(screen.getByRole('button', { name: 'Show in the Transcript: 0:09' }))

    await userEvent.click(screen.getByRole('button', { name: /Outra/ }))
    await screen.findByRole('heading', { level: 2, name: 'Outra' })

    expect(highlighted()).toEqual([])
  })

  describe('to a moment of the Meeting (deep links)', () => {
    function show(highlight: Highlight | null, meeting = launch()): void {
      render(
        <MeetingView
          meeting={meeting}
          folders={[]}
          onMove={async () => {}}
          highlight={highlight}
          onChanged={async () => {}}
          onAsk={() => {}}
        />
      )
    }

    test('lands on the Segment said at that time, in the Transcript', () => {
      show({ source: 'time', startMs: 10_000 })

      expect(selectedTab()).toBe('Transcript')
      expect(highlighted()).toEqual(['Eu preparo o release notes até quinta.'])
      expect(screen.getByText('Eu preparo o release notes até quinta.')).toHaveFocus()
    })

    test('stays where it is when the Meeting has no transcript to land on', () => {
      show({ source: 'time', startMs: 10_000 }, launch({ finalTranscript: [] }))

      expect(selectedTab()).toBe('Summary')
      expect(scrolledTo).toEqual([])
    })

    test('a smooth scroll unless the User reduces motion', () => {
      const calls: ScrollIntoViewOptions[] = []
      Element.prototype.scrollIntoView = function (options?: boolean | ScrollIntoViewOptions) {
        calls.push(options as ScrollIntoViewOptions)
      }
      window.matchMedia = ((query: string) => ({ matches: query.includes('reduce') })) as never
      try {
        show({ source: 'time', startMs: 0 })
      } finally {
        delete (window as Partial<Window>).matchMedia
      }

      expect(calls).toEqual([{ block: 'center', behavior: 'auto' }])
    })
  })
})

describe('the Transcript tab', () => {
  test('shows Turns: the Speaker once, in their colour, and the Turn time in the margin', async () => {
    await open(launch())
    await userEvent.click(tab('Transcript'))

    const turns = within(screen.getByRole('list', { name: 'Final Transcript' })).getAllByRole(
      'listitem'
    )
    expect(
      turns.map((turn) => [
        turn.querySelector('.turn-time')!.textContent,
        turn.querySelector('.segment-speaker')!.textContent,
        turn.getAttribute('data-speaker-colour')
      ])
    ).toEqual([
      ['0:00', 'Ana', '1'],
      ['0:09', 'Bruno', '2'],
      ['0:14', 'Ana', '1'],
      ['1:05', 'Bruno', '2']
    ])
    expect(turns[0]).toHaveTextContent(
      'AnaBom dia, vamos falar do lançamento. Decidimos lançar na sexta.'
    )
  })

  test('says when there is no Final Transcript yet, or none to come', async () => {
    await open(launch({ finalTranscript: [], summary: null, stage: 'transcribing' }))
    await userEvent.click(tab('Transcript'))
    expect(within(panel()).getByText('No Final Transcript yet.')).toBeInTheDocument()
  })

  test('says the Final Transcript comes after a recording Meeting stops', async () => {
    await open(launch({ finalTranscript: [], summary: null, stage: 'recording', source: 'live' }))
    await userEvent.click(tab('Transcript'))
    expect(
      within(panel()).getByText('The Final Transcript comes after the Meeting stops.')
    ).toBeInTheDocument()
  })
})

describe('the toolbar', () => {
  test('has Ask, Copy as context, Export and More in the window toolbar row', async () => {
    await open(launch())

    expect(
      within(toolbar())
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent)
    ).toEqual(['Ask', 'Copy as context', 'Export…', 'More'])
  })

  test('Ask opens the Ask pane', async () => {
    await open(launch())

    await userEvent.click(within(toolbar()).getByRole('button', { name: 'Ask' }))

    expect(await screen.findByRole('heading', { name: /Ask/ })).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
  })

  test('Copy as context copies the Meeting and says how much it took', async () => {
    const meeting = await open(launch())

    await userEvent.click(screen.getByRole('button', { name: 'Copy as context' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Copied as context (about 100 tokens)'
    )
    expect(api.contextCopies).toEqual([[meeting.id]])
  })

  test('Copy as context says why it failed', async () => {
    await open(launch())
    api.contextCopyWillThrow(new Error('Nothing to copy'))

    await userEvent.click(screen.getByRole('button', { name: 'Copy as context' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy: Nothing to copy')
  })

  test('the actions that need a Final Transcript wait for the Meeting to be ready', async () => {
    await open(launch({ stage: 'transcribing', finalTranscript: [], summary: null }))

    expect(screen.getByRole('button', { name: 'Copy as context' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Export…' })).toBeDisabled()
    expect(within(toolbar()).getByRole('button', { name: 'Ask' })).toBeEnabled()
  })

  test('More shows a native menu: Copy Summary, Copy Final Transcript, Rename…, Move to Trash', async () => {
    await open(launch())

    await userEvent.click(screen.getByRole('button', { name: 'More' }))

    expect(api.contextMenus.at(-1)).toEqual([
      { id: 'copy-summary', label: 'Copy Summary', enabled: true, symbol: 'doc.on.doc' },
      {
        id: 'copy-transcript',
        label: 'Copy Final Transcript',
        enabled: true,
        symbol: 'doc.on.doc'
      },
      { type: 'separator' },
      { id: 'rename', label: 'Rename…', symbol: 'pencil' },
      { type: 'separator' },
      { id: 'delete', label: 'Move to Trash', symbol: 'trash' }
    ])
  })

  test('More › Rename… renames the Meeting in place; Escape or clicking away leaves it', async () => {
    await open(launch())

    api.chooseFromMenu('rename')
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'X{Escape}')
    expect(screen.getByRole('heading', { level: 2, name: 'Lançamento' })).toBeInTheDocument()

    api.chooseFromMenu('rename')
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    await userEvent.click(tab('Notes'))
    expect(screen.queryByRole('textbox', { name: 'Title' })).not.toBeInTheDocument()
  })

  test('the More menu does nothing when dismissed', async () => {
    await open(launch())

    await userEvent.click(screen.getByRole('button', { name: 'More' }))

    expect(api.clipboard).toEqual([])
    expect(api.confirmations).toEqual([])
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})
