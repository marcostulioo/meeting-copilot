import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const interrupted = (overrides: Parameters<typeof aMeeting>[0] = {}) =>
  aMeeting({
    source: 'live',
    stage: 'interrupted',
    failureReason: 'Meeting Copilot quit while this Meeting was recording',
    durationMs: 754_000,
    ...overrides
  })

const banner = (): HTMLElement => screen.getByRole('region', { name: 'Interrupted Meetings' })

describe('the interrupted Meetings banner', () => {
  test('lists the Meetings Meeting Copilot quit before finishing, with what was saved', async () => {
    api.save(interrupted({ title: null }))
    api.save(aMeeting({ title: 'Planning' }))
    render(<HistoryWindow />)

    const region = await screen.findByRole('region', { name: 'Interrupted Meetings' })
    expect(region).toHaveTextContent(
      'Meeting Copilot quit before finishing 1 Meeting. Finish it from the audio saved so far, or discard it.'
    )
    const [item] = within(region).getAllByRole('listitem')
    expect(item).toHaveTextContent('Untitled Meeting')
    expect(item).toHaveTextContent('12:34 saved')
    expect(within(item).getByRole('button', { name: 'Finish' })).toBeInTheDocument()
    expect(within(item).getByRole('button', { name: 'Discard…' })).toBeInTheDocument()
  })

  test('is not shown when no Meeting was interrupted', async () => {
    api.save(aMeeting({ title: 'Planning', source: 'live', stage: 'recording' }))
    render(<HistoryWindow />)

    await screen.findByRole('button', { name: /Planning/ })
    expect(screen.queryByRole('region', { name: 'Interrupted Meetings' })).not.toBeInTheDocument()
  })

  test('finishing a Meeting starts its Final Transcript and takes it off the banner', async () => {
    const first = api.save(interrupted({ title: 'Client call' }))
    api.save(interrupted({ title: 'Standup' }))
    render(<HistoryWindow />)
    await screen.findByRole('region', { name: 'Interrupted Meetings' })
    expect(banner()).toHaveTextContent('before finishing 2 Meetings. Finish each')

    const item = within(banner())
      .getByText(/Client call/)
      .closest('li')!
    await userEvent.click(within(item).getByRole('button', { name: 'Finish' }))

    expect(api.finishRequests).toEqual([first.id])
    expect(await within(banner()).findAllByRole('listitem')).toHaveLength(1)
    expect(banner()).not.toHaveTextContent('Client call')
    const listed = screen.getByRole('button', { name: /Client call/ })
    expect(within(listed).getByText('Transcribing')).toBeInTheDocument()
  })

  test('shows why a Meeting could not be finished, and keeps it in the banner', async () => {
    api.save(interrupted({ title: 'Client call' }))
    api.finishWillThrow(new Error('The Meeting engine has been closed'))
    render(<HistoryWindow />)
    await screen.findByRole('region', { name: 'Interrupted Meetings' })

    await userEvent.click(within(banner()).getByRole('button', { name: 'Finish' }))

    expect(
      await within(banner()).findByText('Could not finish it: The Meeting engine has been closed')
    ).toBeInTheDocument()
    expect(banner()).toHaveTextContent('Client call')
  })

  test('discarding a Meeting asks first, then deletes it and its audio', async () => {
    const doomed = api.save(interrupted({ title: 'Client call' }))
    render(<HistoryWindow />)
    await screen.findByRole('region', { name: 'Interrupted Meetings' })

    await userEvent.click(within(banner()).getByRole('button', { name: 'Discard…' }))
    await userEvent.click(within(banner()).getByRole('button', { name: 'Keep it' }))
    expect(await api.getMeeting(doomed.id)).toBeDefined()

    await userEvent.click(within(banner()).getByRole('button', { name: 'Discard…' }))
    expect(banner()).toHaveTextContent('Discard this Meeting and its audio for good?')
    await userEvent.click(within(banner()).getByRole('button', { name: 'Discard' }))

    expect(await api.getMeeting(doomed.id)).toBeUndefined()
    expect(screen.queryByRole('region', { name: 'Interrupted Meetings' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Client call/ })).not.toBeInTheDocument()
  })

  test('shows why a Meeting could not be discarded', async () => {
    api.save(interrupted({ title: 'Client call' }))
    api.deleteWillThrow(new Error('database is locked'))
    render(<HistoryWindow />)
    await screen.findByRole('region', { name: 'Interrupted Meetings' })

    await userEvent.click(within(banner()).getByRole('button', { name: 'Discard…' }))
    await userEvent.click(within(banner()).getByRole('button', { name: 'Discard' }))

    expect(
      await within(banner()).findByText('Could not discard it: database is locked')
    ).toBeInTheDocument()
    expect(within(banner()).getByRole('button', { name: 'Discard…' })).toBeInTheDocument()
  })
})

describe('an interrupted or failed recorded Meeting, opened', () => {
  test('says why it was interrupted and can be finished from there', async () => {
    const meeting = api.save(interrupted({ title: 'Client call' }))
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /^Client call/ }))

    const detail = screen.getByRole('main')
    expect(
      await within(detail).findByText(
        'Interrupted: Meeting Copilot quit while this Meeting was recording. Finish it from the audio saved so far, or delete it.'
      )
    ).toBeInTheDocument()
    await userEvent.click(within(detail).getByRole('button', { name: 'Finish Meeting' }))

    expect(api.finishRequests).toEqual([meeting.id])
    expect(await within(detail).findByText('Producing the Final Transcript…')).toBeInTheDocument()
  })

  test('a recorded Meeting whose Final Transcript failed can be tried again', async () => {
    const meeting = api.save(
      aMeeting({
        title: 'Client call',
        source: 'live',
        stage: 'failed',
        failureReason: 'whisper-server answered HTTP 500'
      })
    )
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /^Client call/ }))

    await screen.findByText('This Meeting failed: whisper-server answered HTTP 500')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(api.finishRequests).toEqual([meeting.id])
    expect(await screen.findByText('Producing the Final Transcript…')).toBeInTheDocument()
  })

  test('shows why trying again did not start', async () => {
    api.save(
      aMeeting({ title: 'Client call', source: 'live', stage: 'failed', failureReason: 'boom' })
    )
    api.finishWillThrow(new Error('The Meeting engine has been closed'))
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /^Client call/ }))

    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(
      await screen.findByText('Could not finish it: The Meeting engine has been closed')
    ).toBeInTheDocument()
  })

  test('an imported Meeting that failed cannot be tried again: its file was not kept', async () => {
    api.save(
      aMeeting({ title: 'Imported', source: 'imported', stage: 'failed', failureReason: 'boom' })
    )
    render(<HistoryWindow />)
    await userEvent.click(await screen.findByRole('button', { name: /^Imported/ }))

    await screen.findByText('This Meeting failed: boom')
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })
})
