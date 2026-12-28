import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Segment, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const transcript: Segment[] = [
  { id: 1, channel: null, speaker: 'Speaker 1', startMs: 0, endMs: 4_000, text: 'Bom dia.' },
  { id: 2, channel: null, speaker: 'Speaker 2', startMs: 4_000, endMs: 8_000, text: 'Eu faço.' }
]

const summary: Summary = {
  decisions: [],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false
}

const planning = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({ title: 'Planejamento', finalTranscript: transcript, summary, ...overrides })

/** Opens a Meeting on its Notes tab (remembered for the next Meeting opened). */
async function openMeeting(title: string): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(title) }))
  await screen.findByRole('heading', { level: 2, name: title })
  await userEvent.click(screen.getByRole('tab', { name: 'Notes' }))
}

const showSummary = (): Promise<void> =>
  userEvent.click(screen.getByRole('tab', { name: 'Summary' }))

const notesField = (): HTMLElement => screen.getByRole('textbox', { name: 'User Notes' })

describe('User Notes in the Meeting detail', () => {
  test('shows the notes typed during the Meeting and saves edits once the User pauses', async () => {
    const meeting = api.save(planning({ userNotes: 'Cobrar a Ana.' }))
    render(<HistoryWindow />)
    await openMeeting('Planejamento')

    expect(screen.getByRole('tabpanel', { name: 'Notes' })).toContainElement(notesField())
    expect(notesField()).toHaveValue('Cobrar a Ana.')
    await userEvent.type(notesField(), ' E o Rui.')

    await waitFor(() =>
      expect(api.userNotesSaves).toEqual([
        { meetingId: meeting.id, notes: 'Cobrar a Ana. E o Rui.' }
      ])
    )
  })

  test('can be written for a Meeting that has none, at any stage', async () => {
    const meeting = api.save(
      planning({ stage: 'interrupted', failureReason: 'quit', summary: null })
    )
    render(<HistoryWindow />)
    await openMeeting('Planejamento')

    expect(notesField()).toHaveValue('')
    await userEvent.type(notesField(), 'Retomar depois')

    await waitFor(() =>
      expect(api.userNotesSaves).toEqual([{ meetingId: meeting.id, notes: 'Retomar depois' }])
    )
  })

  test('while the Meeting records, are left to the floating window so two editors never overwrite each other', async () => {
    const meeting = api.save(
      planning({ source: 'live', stage: 'recording', finalTranscript: [], summary: null })
    )
    render(<HistoryWindow />)
    await openMeeting('Planejamento')

    expect(screen.queryByRole('textbox', { name: 'User Notes' })).not.toBeInTheDocument()
    expect(
      screen.getByText('Type them in the Provisional Transcript window while the Meeting records.')
    ).toBeInTheDocument()

    // Once it stops, the field opens with what was typed in the floating window meanwhile.
    api.save({ ...meeting, stage: 'transcribing', userNotes: 'Digitado na janela flutuante' })
    act(() =>
      api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'transcribing' })
    )
    expect(await screen.findByRole('textbox', { name: 'User Notes' })).toHaveValue(
      'Digitado na janela flutuante'
    )
  })

  test('after editing them, offers to regenerate the Summary so it takes them into account', async () => {
    const meeting = api.save(planning())
    render(<HistoryWindow />)
    await openMeeting('Planejamento')
    expect(screen.queryByRole('button', { name: 'Regenerate Summary' })).not.toBeInTheDocument()

    await userEvent.type(notesField(), 'O prazo é o mais importante.')
    await showSummary()

    expect(
      await screen.findByText('Regenerate the Summary to use your User Notes.')
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate Summary' }))
    expect(api.regenerateRequests).toEqual([meeting.id])
  })

  test('a Speaker rename and a notes edit ask for one regeneration that covers both', async () => {
    api.save(planning())
    render(<HistoryWindow />)
    await openMeeting('Planejamento')

    await userEvent.click(screen.getByRole('button', { name: 'Rename Speaker 2' }))
    const name = screen.getByRole('textbox', { name: 'Name for Speaker 2' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Rui{Enter}')
    await userEvent.type(notesField(), 'Rui assume o deploy.')
    await showSummary()

    expect(
      await screen.findByText(
        'Regenerate the Summary to use the new Speaker names and your User Notes.'
      )
    ).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Regenerate Summary' })).toHaveLength(1)
  })

  test('notes typed just before opening another Meeting are saved to the Meeting they were typed in', async () => {
    const first = api.save(planning())
    api.save(aMeeting({ title: 'Retrospectiva' }))
    render(<HistoryWindow />)
    await openMeeting('Planejamento')
    await userEvent.type(notesField(), 'Só para o planejamento')

    await openMeeting('Retrospectiva')

    expect(api.userNotesSaves).toEqual([{ meetingId: first.id, notes: 'Só para o planejamento' }])
    expect(notesField()).toHaveValue('')
  })
})
