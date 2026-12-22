import { render, screen, within } from '@testing-library/react'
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

  test('lists each Meeting with its title, duration and stage', async () => {
    api.save(aMeeting({ title: 'Sprint planning', durationMs: 83_000, stage: 'ready' }))
    api.save(aMeeting({ title: null, durationMs: null, stage: 'transcribing' }))

    render(<HistoryWindow />)

    const items = await screen.findAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Untitled Meeting')
    expect(items[0]).toHaveTextContent('—')
    expect(within(items[0]).getByText('Transcribing')).toBeInTheDocument()
    expect(items[1]).toHaveTextContent('Sprint planning')
    expect(items[1]).toHaveTextContent('1:23')
    expect(within(items[1]).getByText('Ready')).toBeInTheDocument()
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
      expect(screen.getByRole('heading', { name: 'Final Transcript' })).toBeInTheDocument()
      const segment = (text: string): HTMLElement | null => screen.getByText(text).closest('li')
      expect(segment('Bom dia a todos.')).toHaveTextContent(/^0:00Bom dia a todos\.$/)
      expect(segment('Vamos falar do produto.')).toHaveTextContent(
        /^1:02:03MeVamos falar do produto\.$/
      )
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
})
