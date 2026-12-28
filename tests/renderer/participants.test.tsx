import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Segment, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

// Participants and Speaker name suggestions in the Meeting detail (ticket 48).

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
  segment(1, 'Speaker 1', 'Oi, aqui é o Bruno.'),
  segment(2, 'Speaker 2', 'Eu fecho o relatório até quinta.'),
  segment(3, 'Speaker 1', 'Obrigado, Carla.')
]

const summary: Summary = {
  decisions: [{ text: 'Relatório até quinta', evidenceSegmentIds: [2] }],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false
}

const planning = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({
    title: 'Planejamento',
    finalTranscript: transcript,
    summary,
    nameSuggestions: [
      { label: 'Speaker 1', name: 'Bruno', reason: 'introduced', evidenceSegmentIds: [1] },
      { label: 'Speaker 2', name: 'Carla', reason: 'addressed', evidenceSegmentIds: [2, 3] }
    ],
    ...overrides
  })

async function open(meeting: MeetingDetail): Promise<MeetingDetail> {
  api.save(meeting)
  render(<HistoryWindow />)
  await userEvent.click(await screen.findByRole('button', { name: /Planejamento/ }))
  await screen.findByRole('heading', { level: 2, name: 'Planejamento' })
  return meeting
}

const participantNames = (): string[] =>
  within(screen.getByRole('list', { name: 'Participants' }))
    .queryAllByRole('listitem')
    .flatMap((item) => (item.classList.contains('participant-chip') ? [item.textContent!] : []))
    .map((text) => text.replace('×', ''))

const speakerChips = (): string[] =>
  within(screen.getByRole('list', { name: 'Speakers' }))
    .getAllByRole('button')
    .map((chip) => chip.textContent!)

describe('participants', () => {
  test('show as chips under the title', async () => {
    await open(planning({ participants: ['Ana', 'Bruno'] }))
    expect(participantNames()).toEqual(['Ana', 'Bruno'])
  })

  test('are added by typing, several at once with commas, and the field stays for more', async () => {
    const { id } = await open(planning())
    expect(participantNames()).toEqual([])

    await userEvent.click(screen.getByRole('button', { name: '+ Add participants' }))
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Add participants' }),
      'Ana, Bruno{Enter}'
    )

    await screen.findByText('Ana')
    expect(participantNames()).toEqual(['Ana', 'Bruno'])
    expect(api.participantsSaves).toEqual([{ meetingId: id, names: ['Ana', 'Bruno'] }])
    const field = screen.getByRole('textbox', { name: 'Add participants' })
    expect(field).toHaveValue('')

    // Return on an empty field saves nothing; Escape leaves.
    await userEvent.type(field, '  {Enter}')
    expect(api.participantsSaves).toHaveLength(1)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Add participants' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Add' })).toBeInTheDocument()
  })

  test('leave the field when it loses the focus', async () => {
    await open(planning())

    await userEvent.click(screen.getByRole('button', { name: '+ Add participants' }))
    fireEvent.blur(screen.getByRole('textbox', { name: 'Add participants' }))

    expect(screen.queryByRole('textbox', { name: 'Add participants' })).not.toBeInTheDocument()
  })

  test('are removed with ×', async () => {
    const { id } = await open(planning({ participants: ['Ana', 'Bruno'] }))

    await userEvent.click(screen.getByRole('button', { name: 'Remove Ana' }))

    await screen.findByRole('button', { name: 'Remove Bruno' })
    expect(participantNames()).toEqual(['Bruno'])
    expect(api.participantsSaves.at(-1)).toEqual({ meetingId: id, names: ['Bruno'] })
  })

  test('say why the engine refused them, keeping what was typed', async () => {
    await open(planning())
    api.participantsWillThrow(new Error("A participant's name can be at most 60 characters long"))

    await userEvent.click(screen.getByRole('button', { name: '+ Add participants' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Add participants' }), 'Ana{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Could not change the participants: A participant's name can be at most 60 characters long"
    )
    expect(screen.getByRole('textbox', { name: 'Add participants' })).toHaveValue('Ana')
  })
})

describe('name suggestions', () => {
  test('say which Speaker may be whom and why, with the time of their evidence', async () => {
    await open(planning())

    const suggestions = within(screen.getByRole('region', { name: 'Suggested names' }))
    const items = suggestions.getAllByRole('listitem')
    expect(items.map((item) => item.querySelector('.name-suggestion-text')!.textContent)).toEqual([
      'Speaker 1 may be Bruno · introduced themselves',
      'Speaker 2 may be Carla · was called by name'
    ])
    expect(
      within(items[1]).getByRole('button', { name: 'Show in the Transcript: 0:08, 0:12' })
    ).toBeInTheDocument()
  })

  test('show their evidence Segments on hover, like Summary evidence', async () => {
    await open(planning())

    const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes('Carla ·'))!
    await userEvent.hover(within(item).getByRole('button', { name: /Show in the Transcript/ }))

    const popover = await screen.findByRole('tooltip')
    expect(popover).toHaveTextContent('Eu fecho o relatório até quinta.')
    expect(popover).toHaveTextContent('Obrigado, Carla.')
  })

  test('jump to their evidence in the Transcript', async () => {
    await open(planning())

    const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes('Bruno ·'))!
    await userEvent.click(within(item).getByRole('button', { name: /Show in the Transcript/ }))

    expect(screen.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('aria-selected', 'true')
    expect(document.getElementById('segment-1')).toHaveAttribute('aria-current', 'true')
  })

  test('name the Speaker in one click, as a rename does, and mark the Summary stale', async () => {
    const { id } = await open(planning())

    await userEvent.click(screen.getByRole('button', { name: 'Name Speaker 2 Carla' }))

    await screen.findByRole('button', { name: 'Rename Carla' })
    expect(speakerChips()).toEqual(['Speaker 1', 'Carla'])
    expect(participantNames()).toEqual(['Carla'])
    expect(screen.queryByText(/may be Carla/)).not.toBeInTheDocument()
    expect(screen.getByText(/Regenerate the Summary to use/)).toBeInTheDocument()
    expect((await api.getMeeting(id))!.finalTranscript[1].speaker).toBe('Carla')
  })

  test('are hidden when dismissed', async () => {
    const { id } = await open(planning())

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss Bruno for Speaker 1' }))

    await screen.findByRole('button', { name: 'Dismiss Carla for Speaker 2' })
    expect(screen.queryByText(/may be Bruno/)).not.toBeInTheDocument()
    expect(api.dismissedSuggestions).toEqual([{ meetingId: id, label: 'Speaker 1', name: 'Bruno' }])
    expect(speakerChips()).toEqual(['Speaker 1', 'Speaker 2'])

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss Carla for Speaker 2' }))
    await screen.findByRole('heading', { level: 2, name: 'Planejamento' })
    expect(screen.queryByRole('region', { name: 'Suggested names' })).not.toBeInTheDocument()
  })

  test('say why accepting failed', async () => {
    await open(planning())
    api.nameSuggestionsWillThrow(new Error('This Meeting has no "Speaker 2"'))

    await userEvent.click(screen.getByRole('button', { name: 'Name Speaker 2 Carla' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not use the suggestion: This Meeting has no "Speaker 2"'
    )
    expect(speakerChips()).toEqual(['Speaker 1', 'Speaker 2'])
  })

  test('are not shown when there are none', async () => {
    await open(planning({ nameSuggestions: [] }))

    expect(screen.queryByRole('region', { name: 'Suggested names' })).not.toBeInTheDocument()
  })
})
