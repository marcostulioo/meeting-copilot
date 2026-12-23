import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Segment } from '../../src/engine/types'
import { ProvisionalTranscriptWindow } from '../../src/renderer/src/ProvisionalTranscriptWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
let closeWindow: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
  closeWindow = vi.spyOn(window, 'close').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

const segment = (id: number, speaker: 'Me' | 'Others', startMs: number, text: string): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs: startMs + 2_000,
  text
})

const recording = () =>
  api.save(aMeeting({ source: 'live', stage: 'recording', durationMs: null, title: null }))

/** The Segments shown, as "Speaker time text". */
const shownSegments = (): string[] =>
  within(screen.getByRole('list', { name: 'Provisional Transcript' }))
    .queryAllByRole('listitem')
    .map((item) => item.textContent ?? '')

describe('the Provisional Transcript window', () => {
  test('shows what was said so far in the Meeting being recorded, each Segment by Speaker', async () => {
    const meeting = recording()
    api.provisionalTranscripts.set(meeting.id, [
      segment(1, 'Me', 500, 'Bom dia, pessoal.'),
      segment(2, 'Others', 65_000, 'Bom dia!')
    ])

    render(<ProvisionalTranscriptWindow />)

    expect(await screen.findByText('Bom dia, pessoal.')).toBeInTheDocument()
    expect(shownSegments()).toEqual(['Me0:00Bom dia, pessoal.', 'Others1:05Bom dia!'])
  })

  test('puts "Me" first when both sides start speaking at the same moment', async () => {
    const meeting = recording()
    api.provisionalTranscripts.set(meeting.id, [
      segment(2, 'Others', 1_000, 'Oi!'),
      segment(1, 'Me', 1_000, 'Olá!'),
      segment(3, 'Others', 0, 'Alô?')
    ])

    render(<ProvisionalTranscriptWindow />)

    await screen.findByText('Olá!')
    expect(shownSegments()).toEqual(['Others0:00Alô?', 'Me0:01Olá!', 'Others0:01Oi!'])
  })

  test('says it is listening until the first words are transcribed', async () => {
    recording()
    render(<ProvisionalTranscriptWindow />)

    expect(await screen.findByText('Listening…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop Meeting' })).toBeEnabled()
  })

  test('adds Segments as the engine transcribes them, and replaces one it announces again', async () => {
    const meeting = recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByText('Listening…')

    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(1, 'Me', 0, 'O pipel')]
      })
    )
    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(2, 'Others', 1_000, 'Oi!')]
      })
    )
    // A word split between two chunks was joined: Segment 1 comes again, completed.
    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(1, 'Me', 0, 'O pipeline'), segment(3, 'Me', 4_000, 'quebrou ontem.')]
      })
    )

    expect(shownSegments()).toEqual(['Me0:00O pipeline', 'Others0:01Oi!', 'Me0:04quebrou ontem.'])
    expect(screen.queryByText('Listening…')).not.toBeInTheDocument()
  })

  test('ignores Segments of another Meeting', async () => {
    recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByText('Listening…')

    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: 'another-meeting',
        segments: [segment(9, 'Me', 0, 'Não é desta reunião.')]
      })
    )

    expect(screen.queryByText('Não é desta reunião.')).not.toBeInTheDocument()
  })

  test('keeps the latest Segment in view, unless the User scrolled up to read', async () => {
    const meeting = recording()
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView')
    render(<ProvisionalTranscriptWindow />)
    await screen.findByText('Listening…')

    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(1, 'Me', 0, 'Primeira frase.')]
      })
    )
    expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByText('Primeira frase.').closest('li'))

    // The User scrolls up, away from the bottom.
    const list = screen.getByRole('list', { name: 'Provisional Transcript' })
    const scroller = list.parentElement!
    Object.defineProperties(scroller, {
      scrollHeight: { value: 1_000, configurable: true },
      clientHeight: { value: 200, configurable: true },
      scrollTop: { value: 100, configurable: true, writable: true }
    })
    act(() => scroller.dispatchEvent(new Event('scroll')))
    scrolled.mockClear()
    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(2, 'Others', 3_000, 'Segunda frase.')]
      })
    )
    expect(scrolled).not.toHaveBeenCalled()

    // Back at the bottom, it follows again.
    scroller.scrollTop = 800
    act(() => scroller.dispatchEvent(new Event('scroll')))
    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(3, 'Me', 6_000, 'Terceira frase.')]
      })
    )
    expect(scrolled.mock.contexts.at(-1)).toBe(screen.getByText('Terceira frase.').closest('li'))
  })

  test('stops the Meeting, and closes once the engine says it stopped', async () => {
    const meeting = recording()
    render(<ProvisionalTranscriptWindow />)

    await userEvent.click(await screen.findByRole('button', { name: 'Stop Meeting' }))

    expect(api.stopRequests).toEqual([meeting.id])
    expect(screen.getByRole('button', { name: 'Stopping…' })).toBeDisabled()
    expect(closeWindow).toHaveBeenCalled()
  })

  test('shows why the Meeting could not be stopped, and lets the User try again', async () => {
    recording()
    api.stopWillThrow(new Error('No Meeting is recording'))
    render(<ProvisionalTranscriptWindow />)

    await userEvent.click(await screen.findByRole('button', { name: 'Stop Meeting' }))

    expect(await screen.findByText('Could not stop: No Meeting is recording')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop Meeting' })).toBeEnabled()
    expect(closeWindow).not.toHaveBeenCalled()
  })

  test('closes when the Meeting stops or is deleted elsewhere (e.g. from the menu bar)', async () => {
    const meeting = recording()
    render(<ProvisionalTranscriptWindow />)
    await screen.findByText('Listening…')

    act(() => api.emit({ type: 'meeting-stage-changed', meetingId: 'other', stage: 'ready' }))
    expect(closeWindow).not.toHaveBeenCalled()

    act(() =>
      api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'transcribing' })
    )
    expect(closeWindow).toHaveBeenCalledTimes(1)

    act(() => api.emit({ type: 'meeting-deleted', meetingId: meeting.id }))
    expect(closeWindow).toHaveBeenCalledTimes(2)
  })

  test('says so when no Meeting is being recorded', async () => {
    api.save(aMeeting({ stage: 'ready' }))
    render(<ProvisionalTranscriptWindow />)

    expect(await screen.findByText('No Meeting is being recorded.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Stop Meeting' })).not.toBeInTheDocument()
  })

  test('picks up a Meeting that starts while it is open', async () => {
    render(<ProvisionalTranscriptWindow />)
    await screen.findByText('No Meeting is being recorded.')

    const meeting = recording()
    act(() =>
      api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'recording' })
    )

    expect(await screen.findByText('Listening…')).toBeInTheDocument()
    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(1, 'Others', 0, 'Começou.')]
      })
    )
    expect(shownSegments()).toEqual(['Others0:00Começou.'])
  })

  test('keeps Segments announced while it was still looking up the Meeting', async () => {
    const meeting = recording()
    api.provisionalTranscripts.set(meeting.id, [segment(1, 'Me', 0, 'O pipeline')])
    render(<ProvisionalTranscriptWindow />)
    // Announced before the window read the transcript so far, which already has the joined word.
    act(() =>
      api.emit({
        type: 'provisional-segments',
        meetingId: meeting.id,
        segments: [segment(1, 'Me', 0, 'O pipel'), segment(2, 'Others', 3_000, 'Certo.')]
      })
    )

    expect(await screen.findByText('O pipeline')).toBeInTheDocument()
    expect(shownSegments()).toEqual(['Me0:00O pipeline', 'Others0:03Certo.'])
  })

  test('stops listening to the engine when it goes away', async () => {
    recording()
    const { unmount } = render(<ProvisionalTranscriptWindow />)
    await screen.findByText('Listening…')

    unmount()

    expect(api.listenerCount).toBe(0)
  })
})

describe('User Notes in the Provisional Transcript window', () => {
  const notesField = (): Promise<HTMLElement> =>
    screen.findByRole('textbox', { name: 'User Notes' })

  test('shows the notes already typed for the Meeting, e.g. when the window is reopened', async () => {
    recording().userNotes = 'Cliente pediu desconto.'

    render(<ProvisionalTranscriptWindow />)

    expect(await notesField()).toHaveValue('Cliente pediu desconto.')
  })

  test('saves what the User types once they pause, not on every key', async () => {
    const meeting = recording()
    render(<ProvisionalTranscriptWindow />)

    await userEvent.type(await notesField(), 'Cobrar a Ana')

    expect(api.userNotesSaves).toEqual([])
    await waitFor(() =>
      expect(api.userNotesSaves).toEqual([{ meetingId: meeting.id, notes: 'Cobrar a Ana' }])
    )
    expect(screen.getByText('Saved')).toBeInTheDocument()
  })

  test('saves notes still waiting for the pause before the Meeting stops', async () => {
    const meeting = recording()
    render(<ProvisionalTranscriptWindow />)
    await userEvent.type(await notesField(), 'Último ponto')

    await userEvent.click(screen.getByRole('button', { name: 'Stop Meeting' }))

    expect(api.userNotesSaves).toEqual([{ meetingId: meeting.id, notes: 'Último ponto' }])
    expect(api.stopRequests).toEqual([meeting.id])
  })

  test('saves notes still waiting for the pause when the window is closed', async () => {
    const meeting = recording()
    render(<ProvisionalTranscriptWindow />)
    await userEvent.type(await notesField(), 'Antes de fechar')

    act(() => {
      window.dispatchEvent(new Event('beforeunload'))
    })

    expect(api.userNotesSaves).toEqual([{ meetingId: meeting.id, notes: 'Antes de fechar' }])
  })

  test('says when the notes could not be saved and keeps them in the field', async () => {
    recording()
    api.userNotesWillThrow(new Error('Meeting not found'))
    render(<ProvisionalTranscriptWindow />)

    await userEvent.type(await notesField(), 'Algo')

    expect(
      await screen.findByText('Could not save the User Notes: Meeting not found')
    ).toBeInTheDocument()
    expect(await notesField()).toHaveValue('Algo')
  })

  test('does not stop the Meeting when the notes typed last could not be saved', async () => {
    recording()
    render(<ProvisionalTranscriptWindow />)
    await userEvent.type(await notesField(), 'Importante')
    api.userNotesWillThrow(new Error('disk full'))

    await userEvent.click(screen.getByRole('button', { name: 'Stop Meeting' }))

    expect(api.stopRequests).toEqual([])
    expect(
      screen.getByText('Could not stop: the User Notes were not saved. Try again.')
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Stop Meeting' })).toBeEnabled()
    expect(await notesField()).toHaveValue('Importante')
  })

  test('a save that fails after a newer one succeeded never brings back the older text', async () => {
    const meeting = recording()
    const saves = api.holdUserNotesSaves()
    render(<ProvisionalTranscriptWindow />)
    await userEvent.type(await notesField(), 'Primeiro')
    await waitFor(() => expect(saves.count()).toBe(1))
    await userEvent.type(await notesField(), ' e segundo')
    await userEvent.tab()
    expect(saves.count()).toBe(2)

    await act(async () => saves.succeed(1))
    await act(async () => saves.fail(0, new Error('timeout')))
    act(() => {
      window.dispatchEvent(new Event('beforeunload'))
    })

    expect(saves.count()).toBe(2)
    expect(api.userNotesSaves).toEqual([{ meetingId: meeting.id, notes: 'Primeiro e segundo' }])
    expect(screen.queryByText(/Could not save/)).not.toBeInTheDocument()
  })

  test('has no notes field while no Meeting is being recorded', async () => {
    render(<ProvisionalTranscriptWindow />)

    await screen.findByText('No Meeting is being recorded.')
    expect(screen.queryByRole('textbox', { name: 'User Notes' })).not.toBeInTheDocument()
  })
})
