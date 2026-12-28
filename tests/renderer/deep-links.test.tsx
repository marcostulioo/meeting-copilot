import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

// The main process reads a meetingcopilot:// link and asks the history window to go to its
// Meeting (and moment), or to say why it can't. These tests drive that request.

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
  Element.prototype.scrollIntoView = () => {}
})

const segment = (id: number, startMs: number, text: string) => ({
  id,
  channel: 'system' as const,
  speaker: 'Ana',
  startMs,
  endMs: startMs + 4_000,
  text
})

const planning = () =>
  api.save(
    aMeeting({
      title: 'Planning',
      finalTranscript: [
        segment(1, 0, 'Bom dia.'),
        segment(2, 42_000, 'Lançamos na sexta.'),
        segment(3, 90_000, 'Até mais.')
      ]
    })
  )

const selectedTab = (): string | null =>
  screen.getByRole('tab', { selected: true }).textContent?.trim() ?? null

describe('a deep link', () => {
  test('opens its Meeting on the Transcript, at the moment it names', async () => {
    api.save(aMeeting({ title: 'Another one' }))
    const meeting = planning()
    api.navigate({ type: 'meeting', meetingId: meeting.id, atMs: 45_000 })

    render(<HistoryWindow />)

    expect(await screen.findByRole('heading', { level: 2, name: 'Planning' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('Lançamos na sexta.')).toHaveFocus())
    expect(selectedTab()).toBe('Transcript')
    expect(screen.getByText('Lançamos na sexta.')).toHaveAttribute('aria-current', 'true')
  })

  test('moves an open window to another moment of the Meeting shown', async () => {
    const meeting = planning()
    render(<HistoryWindow />)
    await screen.findByRole('list', { name: 'Meetings' })

    act(() => api.navigate({ type: 'meeting', meetingId: meeting.id, atMs: 42_000 }))
    await screen.findByRole('heading', { level: 2, name: 'Planning' })
    await waitFor(() => expect(screen.getByText('Lançamos na sexta.')).toHaveFocus())

    act(() => api.navigate({ type: 'meeting', meetingId: meeting.id, atMs: 91_000 }))
    await waitFor(() => expect(screen.getByText('Até mais.')).toHaveFocus())
    expect(screen.getByText('Lançamos na sexta.')).not.toHaveAttribute('aria-current')
  })

  test.each([
    ['unknown-meeting', 'Meeting not found', /isn’t in Meeting Copilot/],
    ['trashed-meeting', 'Meeting in the Trash', /Restore it from the Trash/],
    ['not-a-meeting-link', 'Can’t open this link', /doesn’t point to a Meeting/]
  ] as const)('that opens nothing (%s) says why', async (reason, title, text) => {
    api.navigate({ type: 'link-refused', reason })

    render(<HistoryWindow />)

    const message = await screen.findByRole('status')
    expect(within(message).getByRole('heading', { name: title })).toBeInTheDocument()
    expect(message).toHaveTextContent(text)
    expect(screen.queryByText('Select a Meeting to see its transcript.')).not.toBeInTheDocument()
  })

  test('to a Meeting in the Trash offers the Trash, where it can be restored', async () => {
    const meeting = planning()
    await api.trashMeeting(meeting.id)
    api.navigate({ type: 'link-refused', reason: 'trashed-meeting' })
    render(<HistoryWindow />)

    await userEvent.click(await screen.findByRole('button', { name: 'Show Trash' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Trash' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Meeting in the Trash' })).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Planning/ })).toBeInTheDocument()
  })

  test('message goes away when the User goes back to Recent', async () => {
    api.navigate({ type: 'link-refused', reason: 'unknown-meeting' })
    render(<HistoryWindow />)
    await screen.findByRole('heading', { name: 'Meeting not found' })

    await userEvent.click(screen.getByRole('button', { name: 'Recent' }))

    expect(screen.queryByRole('heading', { name: 'Meeting not found' })).not.toBeInTheDocument()
  })

  test('to a Meeting gone by the time the window asks for it says it is not found', async () => {
    api.navigate({ type: 'meeting', meetingId: 'deleted-meanwhile', atMs: 3_000 })

    render(<HistoryWindow />)

    const message = await screen.findByRole('status')
    expect(within(message).getByRole('heading', { name: 'Meeting not found' })).toBeVisible()
  })

  test('message goes away when the User opens a Meeting', async () => {
    planning()
    api.navigate({ type: 'link-refused', reason: 'unknown-meeting' })
    render(<HistoryWindow />)
    await screen.findByRole('heading', { name: 'Meeting not found' })

    await userEvent.click(await screen.findByRole('button', { name: /Planning/ }))

    expect(await screen.findByRole('heading', { level: 2, name: 'Planning' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Meeting not found' })).not.toBeInTheDocument()
  })

  test('to a real Meeting after a refused one shows the Meeting', async () => {
    const meeting = planning()
    api.navigate({ type: 'link-refused', reason: 'not-a-meeting-link' })
    render(<HistoryWindow />)
    await screen.findByRole('heading', { name: 'Can’t open this link' })

    act(() => api.navigate({ type: 'meeting', meetingId: meeting.id }))

    expect(await screen.findByRole('heading', { level: 2, name: 'Planning' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Can’t open this link' })).not.toBeInTheDocument()
  })
})
