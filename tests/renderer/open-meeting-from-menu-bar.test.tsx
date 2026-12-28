import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('opening a Meeting from the menu bar', () => {
  test('the history window opens at the Meeting the menu bar asked for', async () => {
    api.save(aMeeting({ title: 'Sprint planning' }))
    const asked = api.save(aMeeting({ title: 'Client call' }))
    api.navigate({ type: 'meeting', meetingId: asked.id })

    render(<HistoryWindow />)

    expect(await screen.findByRole('heading', { name: 'Client call' })).toBeInTheDocument()
  })

  test('an open history window moves to the next Meeting asked for', async () => {
    const first = api.save(aMeeting({ title: 'Sprint planning' }))
    const second = api.save(aMeeting({ title: 'Client call' }))
    render(<HistoryWindow />)
    await screen.findByRole('list', { name: 'Meetings' })

    act(() => api.navigate({ type: 'meeting', meetingId: first.id }))
    expect(await screen.findByRole('heading', { name: 'Sprint planning' })).toBeInTheDocument()

    act(() => api.navigate({ type: 'meeting', meetingId: second.id }))
    expect(await screen.findByRole('heading', { name: 'Client call' })).toBeInTheDocument()
  })

  test('a request for a Settings pane is not for the history window', async () => {
    api.save(aMeeting({ title: 'Sprint planning' }))
    api.navigate({ type: 'settings-pane', pane: 'recording' })

    render(<HistoryWindow />)

    expect(await screen.findByText('Select a Meeting to see its transcript.')).toBeInTheDocument()
  })
})
