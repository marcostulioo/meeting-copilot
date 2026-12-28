import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Segment } from '../../src/engine/types'
import { ProvisionalTranscriptWindow } from '../../src/renderer/src/ProvisionalTranscriptWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
  vi.spyOn(window, 'close').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const segment = (id: number, speaker: string, startMs: number, endMs: number): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs,
  text: `Frase ${id}.`
})

/** A Meeting being recorded, started `agoMs` ago. */
const recording = (agoMs = 0, userNotes = '') =>
  api.save(
    aMeeting({
      source: 'live',
      stage: 'recording',
      durationMs: null,
      title: null,
      createdAt: new Date(Date.now() - agoMs).toISOString(),
      userNotes
    })
  )

const notesField = (): HTMLElement => screen.getByRole('textbox', { name: 'User Notes' })
const ribbonBands = (): string[] =>
  [
    ...screen
      .getByRole('img', { name: /Speaker turns/ })
      .querySelectorAll<HTMLElement>('[data-speaker-colour]')
  ].map((band) => band.dataset.speakerColour!)

describe('the floating window header', () => {
  test('shows the recording dot and how long the Meeting has been recording, kept current', async () => {
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
    })
    recording(65_000)

    render(<ProvisionalTranscriptWindow />)

    const timer = await screen.findByRole('timer', { name: 'Recording time' })
    expect(timer).toHaveTextContent(/^1:0[56]$/)
    // Lets the clock's effect start its timer before time moves on.
    await act(async () => {})
    act(() => vi.advanceTimersByTime(10_000))
    expect(timer).toHaveTextContent(/^1:1[56]$/)
  })

  test('draws a live ribbon with a band per Speaker turn, in the Speaker’s colour', async () => {
    const meeting = recording()
    api.provisionalTranscripts.set(meeting.id, [
      segment(1, 'Me', 0, 3_000),
      segment(2, 'Me', 3_500, 6_000),
      segment(3, 'Others', 7_000, 9_000)
    ])

    render(<ProvisionalTranscriptWindow />)

    await screen.findByText('Frase 3.')
    expect(ribbonBands()).toEqual(['me', '1'])
    expect(screen.getByRole('img', { name: /Speaker turns/ })).toHaveAccessibleName(
      'Speaker turns so far: 2'
    )

    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(4, 'Me', 10_000, 12_000)]
      })
    )
    expect(ribbonBands()).toEqual(['me', '1', 'me'])
  })
})

describe('Mark moment', () => {
  test('the button marks the moment through the engine, and the notes show it', async () => {
    const meeting = recording()
    render(<ProvisionalTranscriptWindow />)

    await userEvent.click(await screen.findByRole('button', { name: 'Mark moment' }))

    expect(api.marks).toEqual([meeting.id])
    await waitFor(() => expect(notesField()).toHaveValue('★ Marked at 0:42'))
    expect(screen.getByRole('status', { name: 'Last mark' })).toHaveTextContent('Marked 0:42')
  })

  test('a mark from the global shortcut lands after what the User is typing, and is saved with it', async () => {
    const meeting = recording(0, 'Cliente pediu desconto.')
    render(<ProvisionalTranscriptWindow />)
    await userEvent.type(await screen.findByRole('textbox', { name: 'User Notes' }), ' Prazo?')

    // The engine already added the line to the stored notes; the window hears about it.
    act(() =>
      api.emit({
        type: 'moment-marked',
        meetingId: meeting.id,
        atMs: 75_000,
        line: '★ Marked at 1:15'
      })
    )

    expect(notesField()).toHaveValue('Cliente pediu desconto. Prazo?\n★ Marked at 1:15')
    await waitFor(() =>
      expect(api.userNotesSaves.at(-1)).toEqual({
        meetingId: meeting.id,
        notes: 'Cliente pediu desconto. Prazo?\n★ Marked at 1:15'
      })
    )
  })

  test('ignores a mark of another Meeting', async () => {
    recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByRole('textbox', { name: 'User Notes' })

    act(() =>
      api.emit({ type: 'moment-marked', meetingId: 'other', atMs: 0, line: '★ Marked at 0:00' })
    )

    expect(notesField()).toHaveValue('')
  })

  test('says why a moment could not be marked', async () => {
    recording()
    api.markWillThrow(new Error('The Meeting is not being recorded'))
    render(<ProvisionalTranscriptWindow />)

    await userEvent.click(await screen.findByRole('button', { name: 'Mark moment' }))

    expect(
      await screen.findByText('Could not mark: The Meeting is not being recorded')
    ).toBeInTheDocument()
  })

  test('shows the Mark moment shortcut in the button’s tooltip', async () => {
    recording()
    render(<ProvisionalTranscriptWindow />)

    const mark = await screen.findByRole('button', { name: 'Mark moment' })

    await waitFor(() =>
      expect(mark).toHaveAttribute('title', 'Mark this moment in the User Notes (⌥⌘K)')
    )
  })
})

describe('the pill', () => {
  test('the full window turns into the pill, remembered, keeping the header and hiding the rest', async () => {
    const meeting = recording()
    api.provisionalTranscripts.set(meeting.id, [segment(1, 'Me', 0, 2_000)])
    render(<ProvisionalTranscriptWindow />)
    await screen.findByText('Frase 1.')

    await userEvent.click(screen.getByRole('button', { name: 'Collapse to pill' }))

    expect(api.floatingModeChanges).toEqual(['pill'])
    expect(screen.queryByRole('list', { name: 'Provisional Transcript' })).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'User Notes' })).not.toBeInTheDocument()
    const header = screen.getByRole('banner')
    expect(within(header).getByRole('timer', { name: 'Recording time' })).toBeInTheDocument()
    expect(within(header).getByRole('img', { name: /Speaker turns/ })).toBeInTheDocument()
    expect(within(header).getByRole('button', { name: 'Mark moment' })).toBeInTheDocument()
    expect(within(header).getByRole('button', { name: 'Stop Meeting' })).toBeInTheDocument()
  })

  test('opens as the pill when the User left it so, and turns back into the full window', async () => {
    api.floatingMode = 'pill'
    recording()
    render(<ProvisionalTranscriptWindow />)

    await userEvent.click(await screen.findByRole('button', { name: 'Expand to full window' }))

    expect(api.floatingModeChanges).toEqual(['full'])
    expect(screen.getByRole('list', { name: 'Provisional Transcript' })).toBeInTheDocument()
    expect(notesField()).toBeInTheDocument()
  })

  test('slides the notes out while the pointer is over it, and back in after it leaves', async () => {
    api.floatingMode = 'pill'
    recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByRole('button', { name: 'Expand to full window' })
    const page = screen.getByRole('banner').parentElement!

    fireEvent.mouseEnter(page)

    expect(notesField()).toBeVisible()
    await waitFor(() => expect(api.floatingExpansions).toEqual([true]))

    fireEvent.mouseLeave(page)

    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'User Notes' })).not.toBeInTheDocument()
    )
    expect(api.floatingExpansions).toEqual([true, false])
  })

  test('the pointer coming back before it collapses keeps the notes out', async () => {
    api.floatingMode = 'pill'
    recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByRole('button', { name: 'Expand to full window' })
    const page = screen.getByRole('banner').parentElement!

    fireEvent.mouseEnter(page)
    fireEvent.mouseLeave(page)
    fireEvent.mouseEnter(page)
    await new Promise((resolve) => setTimeout(resolve, 500))

    expect(notesField()).toBeVisible()
    expect(api.floatingExpansions).toEqual([true])
  })

  test('stays expanded while the User types in the notes, after the pointer left', async () => {
    api.floatingMode = 'pill'
    recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByRole('button', { name: 'Expand to full window' })
    const page = screen.getByRole('banner').parentElement!

    fireEvent.mouseEnter(page)
    await userEvent.click(notesField())
    fireEvent.mouseLeave(page)
    await new Promise((resolve) => setTimeout(resolve, 500))

    expect(notesField()).toBeVisible()
    act(() => notesField().blur())
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'User Notes' })).not.toBeInTheDocument()
    )
  })

  test('the full window never asks to expand or collapse', async () => {
    recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByRole('button', { name: 'Collapse to pill' })
    const page = screen.getByRole('banner').parentElement!

    fireEvent.mouseEnter(page)
    fireEvent.mouseLeave(page)
    await new Promise((resolve) => setTimeout(resolve, 500))

    expect(api.floatingExpansions).toEqual([])
  })
})
