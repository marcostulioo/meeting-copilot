import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Segment } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('live Meetings in the history window', () => {
  test('shows a Meeting being recorded, with no transcript yet', async () => {
    api.save(aMeeting({ source: 'live', stage: 'recording', durationMs: null }))
    render(<HistoryWindow />)

    const item = await screen.findByRole('button', { name: /Untitled Meeting/ })
    expect(within(item).getByText('Recording')).toBeInTheDocument()
    await userEvent.click(item)

    expect(
      await screen.findByText('Recording… The Final Transcript comes after the Meeting stops.')
    ).toBeInTheDocument()
    expect(screen.queryByText('No speech was found in this audio.')).not.toBeInTheDocument()
  })

  test('labels each Segment of a recorded Meeting with its Speaker', async () => {
    api.save(
      aMeeting({
        source: 'live',
        title: 'Client call',
        finalTranscript: [
          {
            id: 1,
            channel: 'microphone',
            speaker: 'Me',
            startMs: 500,
            endMs: 1_500,
            text: 'Bom dia, pessoal.'
          },
          {
            id: 2,
            channel: 'system',
            speaker: 'Others',
            startMs: 1_600,
            endMs: 1_900,
            text: 'Bom dia!'
          }
        ]
      })
    )
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Client call/ }))

    const mine = within((await screen.findByText('Bom dia, pessoal.')).closest('li')!)
    expect(mine.getByText('Me')).toBeInTheDocument()
    const theirs = within(screen.getByText('Bom dia!').closest('li')!)
    expect(theirs.getByText('Others')).toBeInTheDocument()
    expect(screen.getByText(/Recorded/)).toBeInTheDocument()
  })

  test('follows a Meeting from recording to its Final Transcript as the engine reports it', async () => {
    render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)

    const meeting = api.save(
      aMeeting({ source: 'live', title: null, stage: 'recording', durationMs: null })
    )
    act(() =>
      api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'recording' })
    )
    await userEvent.click(await screen.findByRole('button', { name: /Untitled Meeting/ }))
    await screen.findByText(/^Recording…/)

    // A warning about a silent Channel changes nothing in the history window.
    act(() => api.emit({ type: 'channel-silent', meetingId: meeting.id, channel: 'system' }))

    api.save({ ...meeting, stage: 'transcribing', durationMs: 83_000 })
    act(() =>
      api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'transcribing' })
    )
    expect(await screen.findByText('Producing the Final Transcript…')).toBeInTheDocument()
    expect(screen.queryByText(/^Recording…/)).not.toBeInTheDocument()

    api.save({
      ...meeting,
      stage: 'ready',
      durationMs: 83_000,
      finalTranscript: [
        {
          id: 7,
          channel: 'system',
          speaker: 'Others',
          startMs: 0,
          endMs: 2_000,
          text: 'Vamos começar.'
        }
      ]
    })
    act(() => api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'ready' }))

    const segment = within((await screen.findByText('Vamos começar.')).closest('li')!)
    expect(segment.getByText('Others')).toBeInTheDocument()
    expect(
      within(screen.getByRole('button', { name: /Untitled Meeting/ })).getByText(/1:23/)
    ).toBeInTheDocument()
  })

  test('offers to rename the voices of the other side, "Others" included, but not "Me"', async () => {
    const segment = (id: number, speaker: string, text: string): Segment => ({
      id,
      channel: speaker === 'Me' ? 'microphone' : 'system',
      speaker,
      startMs: id * 2_000,
      endMs: id * 2_000 + 1_500,
      text
    })
    api.save(
      aMeeting({
        source: 'live',
        title: 'Client call',
        finalTranscript: [
          segment(1, 'Speaker 1', 'Oi, tudo bem?'),
          segment(2, 'Me', 'Tudo ótimo.'),
          segment(3, 'Others', 'Pode ser.')
        ]
      })
    )
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /Client call/ }))

    const speakers = await screen.findByRole('region', { name: 'Speakers' })
    expect(within(speakers).getByRole('button', { name: 'Rename Speaker 1' })).toBeInTheDocument()
    expect(within(speakers).queryByRole('button', { name: 'Rename Me' })).not.toBeInTheDocument()

    await userEvent.click(within(speakers).getByRole('button', { name: 'Rename Others' }))
    const input = screen.getByRole('textbox', { name: 'Name for Others' })
    await userEvent.clear(input)
    await userEvent.type(input, 'Ana')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    const theirs = within((await screen.findByText('Pode ser.')).closest('li')!)
    expect(await theirs.findByText('Ana')).toBeInTheDocument()
    expect(
      within(screen.getByText('Tudo ótimo.').closest('li')!).getByText('Me')
    ).toBeInTheDocument()
  })
})
