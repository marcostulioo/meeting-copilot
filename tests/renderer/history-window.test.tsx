import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import type { MeetingDetail } from '../../src/engine/types'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('history window', () => {
  test('invites the User to import audio when there are no Meetings yet', async () => {
    render(<HistoryWindow />)

    expect(await screen.findByText(/No Meetings yet/)).toBeInTheDocument()
    expect(screen.getByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import audio…' })).toBeInTheDocument()
  })

  test('lists each Meeting with its title, duration and stage until it is ready', async () => {
    api.save(aMeeting({ title: 'Sprint planning', durationMs: 83_000, stage: 'ready' }))
    api.save(aMeeting({ title: null, durationMs: null, stage: 'transcribing' }))

    render(<HistoryWindow />)

    const items = within(await screen.findByRole('list', { name: 'Meetings' })).getAllByRole(
      'listitem'
    )
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Untitled Meeting')
    expect(items[0]).toHaveTextContent('—')
    expect(within(items[0]).getByText('Transcribing')).toBeInTheDocument()
    expect(items[1]).toHaveTextContent('Sprint planning')
    expect(items[1]).toHaveTextContent('1:23')
    expect(within(items[1]).queryByText('Ready')).not.toBeInTheDocument()
    expect(screen.queryByText(/No Meetings yet/)).not.toBeInTheDocument()
  })

  describe('opening a Meeting', () => {
    test('shows its Final Transcript with timestamps and Speakers', async () => {
      api.save(
        aMeeting({
          title: 'Sprint planning',
          finalTranscript: [
            {
              id: 1,
              channel: null,
              speaker: null,
              startMs: 0,
              endMs: 4_000,
              text: 'Bom dia a todos.'
            },
            {
              id: 2,
              channel: 'microphone',
              speaker: 'Me',
              startMs: 3_723_000,
              endMs: 3_725_000,
              text: 'Vamos falar do produto.'
            }
          ]
        })
      )
      render(<HistoryWindow />)

      await userEvent.click(await screen.findByRole('button', { name: /Sprint planning/ }))

      expect(await screen.findByRole('heading', { name: 'Sprint planning' })).toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: 'Transcript' }))
      expect(screen.getByRole('list', { name: 'Final Transcript' })).toBeInTheDocument()
      const first = within(screen.getByText('Bom dia a todos.').closest('li')!)
      expect(first.getByText('0:00')).toBeInTheDocument()
      const second = within(screen.getByText('Vamos falar do produto.').closest('li')!)
      expect(second.getByText('1:02:03')).toBeInTheDocument()
      expect(second.getByText('Me')).toBeInTheDocument()
      expect(screen.getByText(/Imported/)).toBeInTheDocument()
      expect(screen.queryByText('Select a Meeting to see its transcript.')).not.toBeInTheDocument()
    })

    async function open(meeting: MeetingDetail): Promise<void> {
      api.save(meeting)
      render(<HistoryWindow />)
      await userEvent.click(await screen.findByRole('button', { name: /Untitled Meeting/ }))
      await screen.findByRole('heading', { name: 'Untitled Meeting' })
    }

    test('explains why a failed Meeting failed', async () => {
      await open(aMeeting({ stage: 'failed', failureReason: 'Could not decode the audio file' }))

      expect(
        screen.getByText('This Meeting failed: Could not decode the audio file')
      ).toBeInTheDocument()
    })

    test('says the reason is unknown when a failed Meeting has none', async () => {
      await open(aMeeting({ stage: 'failed', failureReason: null }))

      expect(screen.getByText('This Meeting failed: unknown reason')).toBeInTheDocument()
    })

    test('says the Final Transcript is on its way while transcribing', async () => {
      await open(aMeeting({ stage: 'transcribing' }))

      expect(screen.getByText('Producing the Final Transcript…')).toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Final Transcript' })).not.toBeInTheDocument()
    })

    test('says no speech was found when a ready Meeting has an empty Final Transcript', async () => {
      await open(aMeeting({ stage: 'ready', finalTranscript: [] }))

      expect(screen.getByText('No speech was found in this audio.')).toBeInTheDocument()
    })

    test('tells a recorded Meeting apart from an imported one', async () => {
      await open(aMeeting({ source: 'live' }))

      expect(screen.getByText(/Recorded/)).toBeInTheDocument()
      expect(screen.queryByText(/Imported/)).not.toBeInTheDocument()
    })
  })

  describe('importing audio', () => {
    test('opens the first imported Meeting and adds it to the list', async () => {
      render(<HistoryWindow />)
      await screen.findByText(/No Meetings yet/)
      api.importWillReturn({ imported: [aMeeting({ title: 'Planning', stage: 'transcribing' })] })

      await userEvent.click(screen.getByRole('button', { name: 'Import audio…' }))

      expect(await screen.findByRole('heading', { name: 'Planning' })).toBeInTheDocument()
      expect(screen.queryByText(/No Meetings yet/)).not.toBeInTheDocument()
    })

    test('shows why each refused file failed, keeping the ones that were imported', async () => {
      render(<HistoryWindow />)
      api.importWillReturn({
        imported: [aMeeting({ title: 'Planning' })],
        failed: [
          { filePath: '/tmp/notes.txt', reason: 'Unsupported audio file ".txt"' },
          { filePath: '/tmp/gone.m4a', reason: 'Audio file not found: /tmp/gone.m4a' }
        ]
      })

      await userEvent.click(await screen.findByRole('button', { name: 'Import audio…' }))

      const error = await screen.findByText(/Unsupported audio file/)
      expect(error).toHaveTextContent('Unsupported audio file ".txt" Audio file not found')
      expect(screen.getByRole('button', { name: /Planning/ })).toBeInTheDocument()
    })

    test('shows the error when the import itself fails', async () => {
      render(<HistoryWindow />)
      api.importWillThrow(new Error('The Meeting engine has been closed'))

      await userEvent.click(await screen.findByRole('button', { name: 'Import audio…' }))

      expect(await screen.findByText('The Meeting engine has been closed')).toBeInTheDocument()
    })

    test('shows a failure that is not an Error as text', async () => {
      render(<HistoryWindow />)
      api.importWillThrow('IPC channel closed')

      await userEvent.click(await screen.findByRole('button', { name: 'Import audio…' }))

      expect(await screen.findByText('IPC channel closed')).toBeInTheDocument()
    })

    test('clears the previous error when the User imports again', async () => {
      render(<HistoryWindow />)
      api.importWillThrow(new Error('The Meeting engine has been closed'))
      await userEvent.click(await screen.findByRole('button', { name: 'Import audio…' }))
      await screen.findByText('The Meeting engine has been closed')

      api.importWillReturn({ imported: [aMeeting({ title: 'Planning' })] })
      await userEvent.click(screen.getByRole('button', { name: 'Import audio…' }))

      await screen.findByRole('heading', { name: 'Planning' })
      expect(screen.queryByText('The Meeting engine has been closed')).not.toBeInTheDocument()
    })
  })

  describe('live updates from the engine', () => {
    test('updates the open Meeting and its stage in the list when it becomes ready', async () => {
      const meeting = api.save(aMeeting({ title: 'Planning', stage: 'transcribing' }))
      render(<HistoryWindow />)
      await userEvent.click(await screen.findByRole('button', { name: /Planning/ }))
      await screen.findByText('Producing the Final Transcript…')

      api.save({
        ...meeting,
        stage: 'ready',
        finalTranscript: [
          { id: 1, channel: null, speaker: null, startMs: 0, endMs: 2_000, text: 'Bom dia.' }
        ]
      })
      act(() => api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'ready' }))

      expect(await screen.findByText('Bom dia.')).toBeInTheDocument()
      expect(screen.queryByText('Producing the Final Transcript…')).not.toBeInTheDocument()
      await waitFor(() =>
        expect(
          within(screen.getByRole('button', { name: /Planning/ })).queryByText('Transcribing')
        ).not.toBeInTheDocument()
      )
    })

    test('updates another Meeting in the list without leaving the open one', async () => {
      api.save(aMeeting({ title: 'Open one', stage: 'ready' }))
      const other = api.save(aMeeting({ title: 'Other one', stage: 'transcribing' }))
      render(<HistoryWindow />)
      await userEvent.click(await screen.findByRole('button', { name: /Open one/ }))
      await screen.findByRole('heading', { name: 'Open one' })

      api.save({ ...other, stage: 'failed', failureReason: 'whisper-server stopped unexpectedly' })
      act(() =>
        api.emit({
          type: 'meeting-stage-changed',
          meetingId: other.id,
          stage: 'failed',
          reason: 'whisper-server stopped unexpectedly'
        })
      )

      const otherItem = screen.getByRole('button', { name: /Other one/ })
      expect(await within(otherItem).findByText('Failed')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Open one' })).toBeInTheDocument()
    })

    test('ignores the transcriber starting and stopping', async () => {
      const meeting = api.save(aMeeting({ title: 'Planning', stage: 'transcribing' }))
      render(<HistoryWindow />)
      await screen.findByText('Transcribing')

      api.save({ ...meeting, stage: 'ready' })
      // An async act flushes any list refresh these events would have started.
      await act(async () => {
        api.emit({ type: 'transcriber-started', url: 'http://127.0.0.1:1234' })
        api.emit({ type: 'transcriber-stopped', reason: 'idle' })
      })

      expect(screen.getByText('Transcribing')).toBeInTheDocument()
    })

    test('stops listening to the engine when the window goes away', async () => {
      const { unmount } = render(<HistoryWindow />)
      await screen.findByText(/No Meetings yet/)
      expect(api.listenerCount).toBe(1)

      unmount()

      expect(api.listenerCount).toBe(0)
    })
  })

  test('shows the Meeting the User picked last, even if an earlier one answers later', async () => {
    const first = api.save(aMeeting({ title: 'First' }))
    const second = api.save(aMeeting({ title: 'Second' }))
    render(<HistoryWindow />)
    const answers = api.holdMeetingAnswers()

    await userEvent.click(await screen.findByRole('button', { name: /First/ }))
    await userEvent.click(screen.getByRole('button', { name: /Second/ }))
    await act(async () => answers.release(second.id))
    await screen.findByRole('heading', { name: 'Second' })
    await act(async () => answers.release(first.id))

    expect(screen.getByRole('heading', { name: 'Second' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'First' })).not.toBeInTheDocument()
  })
})
