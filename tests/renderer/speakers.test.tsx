import { render, screen, within } from '@testing-library/react'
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

const segment = (id: number, speaker: string | null, text: string): Segment => ({
  id,
  channel: null,
  speaker,
  startMs: id * 4_000,
  endMs: id * 4_000 + 4_000,
  text
})

const transcript: Segment[] = [
  segment(1, 'Speaker 1', 'Bom dia, vamos revisar o cronograma.'),
  segment(2, 'Speaker 2', 'Eu termino a integração até sexta.'),
  segment(3, null, 'Hum.'),
  segment(4, 'Speaker 1', 'Ótimo, obrigado.')
]

const summary: Summary = {
  decisions: [],
  actionItems: [
    {
      text: 'Terminar a integração',
      owner: 'Speaker 2',
      dueDate: 'sexta',
      evidenceSegmentIds: [2],
      done: false
    }
  ],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false
}

async function open(meeting: MeetingDetail): Promise<MeetingDetail> {
  api.save(meeting)
  render(<HistoryWindow />)
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(meeting.title!) }))
  await screen.findByRole('heading', { level: 2, name: meeting.title! })
  return meeting
}

const speakerOf = (text: string): string | null =>
  screen.getByText(text).closest('li')!.querySelector('.segment-speaker')?.textContent ?? null

describe('Speakers in a Meeting', () => {
  test('the transcript shows who said each Segment, and nothing when the voice is unknown', async () => {
    await open(aMeeting({ title: 'Cronograma', finalTranscript: transcript }))

    expect(speakerOf('Bom dia, vamos revisar o cronograma.')).toBe('Speaker 1')
    expect(speakerOf('Eu termino a integração até sexta.')).toBe('Speaker 2')
    expect(speakerOf('Hum.')).toBeNull()
    const speakers = screen.getByRole('list', { name: 'Speakers' })
    expect(
      within(speakers)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(['Speaker 1', 'Speaker 2'])
  })

  test('has no Speaker chips when no voice was told apart', async () => {
    await open(
      aMeeting({ title: 'Sem vozes', finalTranscript: [segment(1, null, 'Olá a todos.')] })
    )

    expect(screen.queryByRole('list', { name: 'Speakers' })).not.toBeInTheDocument()
  })

  test('renaming a Speaker shows the name on all of their Segments', async () => {
    const meeting = await open(aMeeting({ title: 'Cronograma', finalTranscript: transcript }))

    await userEvent.click(screen.getByRole('button', { name: 'Rename Speaker 1' }))
    const input = screen.getByRole('textbox', { name: 'Name for Speaker 1' })
    expect(input).toHaveValue('Speaker 1')
    await userEvent.clear(input)
    await userEvent.type(input, 'Luciana{Enter}')

    expect(await screen.findByRole('button', { name: 'Rename Luciana' })).toBeInTheDocument()
    expect(speakerOf('Bom dia, vamos revisar o cronograma.')).toBe('Luciana')
    expect(speakerOf('Ótimo, obrigado.')).toBe('Luciana')
    expect(speakerOf('Eu termino a integração até sexta.')).toBe('Speaker 2')
    // The chip still says which voice it was.
    expect(screen.getByRole('button', { name: 'Rename Luciana' })).toHaveAttribute(
      'title',
      'Speaker 1 · Rename'
    )
    await expect(api.getMeeting(meeting.id)).resolves.toMatchObject({
      speakers: [
        { label: 'Speaker 1', name: 'Luciana' },
        { label: 'Speaker 2', name: 'Speaker 2' }
      ]
    })
  })

  test('clicking elsewhere, or pressing Escape, keeps the old name', async () => {
    await open(aMeeting({ title: 'Cronograma', finalTranscript: transcript }))

    await userEvent.click(screen.getByRole('button', { name: 'Rename Speaker 2' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Name for Speaker 2' }), 'Rocko')
    await userEvent.click(screen.getByRole('heading', { level: 2, name: 'Cronograma' }))
    expect(screen.queryByRole('textbox', { name: 'Name for Speaker 2' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Rename Speaker 2' }))
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Name for Speaker 2' }),
      'Rocko{Escape}'
    )

    expect(screen.queryByRole('textbox', { name: 'Name for Speaker 2' })).not.toBeInTheDocument()
    expect(speakerOf('Eu termino a integração até sexta.')).toBe('Speaker 2')
  })

  test('shows why a rename was refused and keeps the field open', async () => {
    await open(aMeeting({ title: 'Cronograma', finalTranscript: transcript }))
    api.renameSpeakerWillThrow(new Error('This Meeting has no "Speaker 1"'))

    await userEvent.click(screen.getByRole('button', { name: 'Rename Speaker 1' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Name for Speaker 1' }), 'X{Enter}')

    expect(await screen.findByText('This Meeting has no "Speaker 1"')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Name for Speaker 1' })).toBeInTheDocument()
  })

  test('after a rename, offers to regenerate the Summary so it uses the new names', async () => {
    const meeting = await open(
      aMeeting({ title: 'Cronograma', finalTranscript: transcript, summary })
    )
    expect(screen.queryByRole('button', { name: 'Regenerate Summary' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Rename Speaker 2' }))
    const input = screen.getByRole('textbox', { name: 'Name for Speaker 2' })
    await userEvent.clear(input)
    await userEvent.type(input, 'Rocko{Enter}')
    expect(
      await screen.findByText('Regenerate the Summary to use the new Speaker names.')
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate Summary' }))

    expect(api.regenerateRequests).toEqual([meeting.id])
  })

  test('says when Speakers are being told apart', async () => {
    await open(
      aMeeting({ title: 'Cronograma', stage: 'separating-speakers', finalTranscript: transcript })
    )

    expect(screen.getByText('Telling Speakers apart…')).toBeInTheDocument()
  })
})
