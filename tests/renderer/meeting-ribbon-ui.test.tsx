import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Segment, Summary } from '../../src/engine/types'
import { MeetingView } from '../../src/renderer/src/MeetingView'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

beforeEach(() => {
  window.meetingCopilot = new FakeMeetingCopilotApi()
})
afterEach(() => {
  delete (window as Partial<Window>).matchMedia
})

const segment = (id: number, speaker: string | null, startMs: number, text: string): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs: startMs + 4_000,
  text
})

const transcript: Segment[] = [
  segment(11, 'Ana', 0, 'Bom dia, vamos falar do lançamento.'),
  segment(12, 'Ana', 4_000, 'Decidimos lançar na sexta.'),
  segment(13, 'Bruno', 9_000, 'Eu preparo o release notes até quinta.'),
  segment(14, 'Ana', 14_000, 'Confirmado, sexta então.'),
  segment(15, 'Bruno', 65_000, 'O suporte estará pronto?')
]

const summary: Summary = {
  decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [14, 12] }],
  actionItems: [
    {
      text: 'Preparar o release notes',
      owner: 'Bruno',
      dueDate: null,
      evidenceSegmentIds: [13],
      done: false
    }
  ],
  openQuestions: [{ text: 'O suporte estará pronto?', evidenceSegmentIds: [15] }],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false
}

const launch = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({
    title: 'Lançamento',
    durationMs: 80_000,
    finalTranscript: transcript,
    summary,
    ...overrides
  })

function show(meeting = launch()): void {
  render(
    <MeetingView
      meeting={meeting}
      folders={[]}
      onMove={async () => {}}
      highlight={null}
      onChanged={async () => {}}
      onAsk={() => {}}
    />
  )
}

const ribbon = (): HTMLElement => screen.getByRole('region', { name: 'Meeting ribbon' })
const ticks = (): HTMLElement[] => within(ribbon()).queryAllByRole('button')
const tick = (name: RegExp): HTMLElement => within(ribbon()).getByRole('button', { name })
const bands = (): HTMLElement[] => [...ribbon().querySelectorAll<HTMLElement>('.ribbon-band')]
/** The halo a tick shows when it pulses: one per jump, its animation runs once. */
const pulses = (tick: HTMLElement): Element[] => [...tick.querySelectorAll('.ribbon-pulse')]
const selectedTab = (): string => screen.getByRole('tab', { selected: true }).textContent!
const highlighted = (): string[] =>
  [...document.querySelectorAll('.transcript [aria-current="true"]')].map((s) => s.textContent!)

describe('the Meeting ribbon', () => {
  test('sits between the Speaker chips and the tabs', () => {
    show()

    const speakers = screen.getByRole('list', { name: 'Speakers' })
    const tabs = screen.getByRole('tablist', { name: 'Meeting' })
    expect(speakers.compareDocumentPosition(ribbon())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(ribbon().compareDocumentPosition(tabs)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  test('shows a band per Speaker turn in the Speaker’s colour, along the whole Meeting', () => {
    show()

    expect(bands().map((b) => [b.dataset.speakerColour, b.style.left, b.style.width])).toEqual([
      ['1', '0%', '10%'],
      ['2', '11.25%', '5%'],
      ['1', '17.5%', '5%'],
      ['2', '81.25%', '5%']
    ])
    expect(within(ribbon()).getByRole('img', { name: 'Speaker turns: 4' })).toBeInTheDocument()
  })

  test('has a tick per claim, in time order, named by the claim and its time', () => {
    show()

    expect(ticks().map((t) => t.getAttribute('aria-label'))).toEqual([
      'Decision: Lançar na sexta, at 0:04',
      'Action Item: Preparar o release notes, at 0:09',
      'Open Question: O suporte estará pronto?, at 1:05'
    ])
    expect(ticks().map((t) => t.style.left)).toEqual(['5%', '11.25%', '81.25%'])
  })

  test('hovering a tick shows its claim; leaving hides it', async () => {
    show()

    await userEvent.hover(tick(/^Action Item/))
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent('Action Item')
    expect(tooltip).toHaveTextContent('Preparar o release notes')
    expect(tooltip).toHaveTextContent('0:09')
    expect(tick(/^Action Item/)).toHaveAccessibleDescription(/Preparar o release notes/)

    await userEvent.unhover(tick(/^Action Item/))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  test('clicking a tick jumps to its evidence in the Transcript, selects it and pulses it once', async () => {
    show()

    await userEvent.click(tick(/^Decision/))

    expect(selectedTab()).toBe('Transcript')
    expect(highlighted()).toEqual(['Decidimos lançar na sexta.', 'Confirmado, sexta então.'])
    expect(tick(/^Decision/)).toHaveAttribute('aria-current', 'true')
    expect(pulses(tick(/^Decision/))).toHaveLength(1)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    await userEvent.click(tick(/^Open Question/))
    expect(tick(/^Decision/)).not.toHaveAttribute('aria-current')
    expect(pulses(tick(/^Decision/))).toHaveLength(0)
    expect(tick(/^Open Question/)).toHaveAttribute('aria-current', 'true')
    expect(pulses(tick(/^Open Question/))).toHaveLength(1)
    expect(highlighted()).toEqual(['O suporte estará pronto?'])
  })

  test('does not pulse with Reduce motion on', async () => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce') })) as never
    show()

    await userEvent.click(tick(/^Decision/))

    expect(tick(/^Decision/)).toHaveAttribute('aria-current', 'true')
    expect(pulses(tick(/^Decision/))).toHaveLength(0)
  })

  test('the ticks are one stop of the Tab key, and arrow keys move along them in time order', async () => {
    show()

    await userEvent.tab()
    // The toolbar buttons and the chips come first; tab until the ribbon.
    while (!ribbon().contains(document.activeElement)) await userEvent.tab()
    expect(tick(/^Decision/)).toHaveFocus()
    expect(screen.getByRole('tooltip')).toHaveTextContent('Lançar na sexta')

    await userEvent.keyboard('{ArrowRight}')
    expect(tick(/^Action Item/)).toHaveFocus()
    expect(screen.getByRole('tooltip')).toHaveTextContent('Preparar o release notes')
    await userEvent.keyboard('{End}')
    expect(tick(/^Open Question/)).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(tick(/^Open Question/)).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(tick(/^Decision/)).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(tick(/^Decision/)).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}{Escape}')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    await userEvent.tab()
    expect(ribbon().contains(document.activeElement)).toBe(false)
    await userEvent.tab({ shift: true })
    expect(tick(/^Action Item/)).toHaveFocus()

    await userEvent.keyboard('{Enter}')
    expect(selectedTab()).toBe('Transcript')
    expect(highlighted()).toEqual(['Eu preparo o release notes até quinta.'])
  })

  test('a moment the User marked is a tick of its own that jumps to that time', async () => {
    show(launch({ userNotes: 'Ideias\n★ Marked at 0:15 preço' }))

    const mark = tick(/^Marked moment/)
    expect(mark).toHaveAccessibleName('Marked moment: preço, at 0:15')
    expect(mark).toHaveClass('ribbon-tick-mark')

    await userEvent.click(mark)
    expect(highlighted()).toEqual(['Confirmado, sexta então.'])
  })

  test('without a Summary (or when it failed) shows only the Speaker turns', () => {
    show(launch({ summary: null, summaryFailureReason: 'The provider refused the request.' }))

    expect(bands()).toHaveLength(4)
    expect(ticks()).toEqual([])
    expect(within(ribbon()).queryByRole('toolbar')).not.toBeInTheDocument()
  })

  test('without Speakers shows the ticks on a plain ribbon', () => {
    show(
      launch({ finalTranscript: transcript.map((s) => ({ ...s, speaker: null })), speakers: [] })
    )

    expect(bands()).toEqual([])
    expect(ticks()).toHaveLength(3)
  })

  test('is not shown when there is nothing to lay out', () => {
    show(launch({ stage: 'failed', failureReason: 'whisper crashed', finalTranscript: [] }))
    expect(screen.queryByRole('region', { name: 'Meeting ribbon' })).not.toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: 'Meeting' })).toBeInTheDocument()
  })

  test('nor for a Meeting with no Speakers and no Summary', () => {
    show(
      launch({
        finalTranscript: transcript.map((s) => ({ ...s, speaker: null })),
        speakers: [],
        summary: null
      })
    )
    expect(screen.queryByRole('region', { name: 'Meeting ribbon' })).not.toBeInTheDocument()
  })
})
