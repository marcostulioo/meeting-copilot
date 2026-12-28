import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Segment, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { ProvisionalTranscriptWindow } from '../../src/renderer/src/ProvisionalTranscriptWindow'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

// Each Speaker's colour where the app shows Speakers, and "Your name" in Settings. The colour
// shows as `data-speaker-colour` ("me" or 1…5), which speakers.css paints with the tokens.

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const segment = (
  id: number,
  speaker: string | null,
  text: string,
  channel: Segment['channel'] = 'system'
): Segment => ({ id, channel, speaker, startMs: id * 4_000, endMs: id * 4_000 + 4_000, text })

// The engine shows the User's Segments with the User's name ("Marcos") on the microphone Channel.
const transcript: Segment[] = [
  segment(1, 'Ana', 'Bom dia, vamos revisar o cronograma.'),
  segment(2, 'Marcos', 'Eu mando o relatório.', 'microphone'),
  segment(3, 'Speaker 2', 'Eu termino a integração até sexta.'),
  segment(4, null, 'Hum.'),
  segment(5, 'Ana', 'Ótimo, obrigado.')
]

const summary: Summary = {
  decisions: [],
  actionItems: [
    {
      text: 'Mandar o relatório',
      owner: 'Marcos',
      dueDate: null,
      evidenceSegmentIds: [2],
      done: false
    },
    { text: 'Revisar o texto', owner: 'Me', dueDate: null, evidenceSegmentIds: [2], done: false },
    {
      text: 'Terminar a integração',
      owner: 'speaker 2',
      dueDate: null,
      evidenceSegmentIds: [3],
      done: false
    },
    {
      text: 'Ligar para o fornecedor',
      owner: 'João',
      dueDate: null,
      evidenceSegmentIds: [1],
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

async function openMeeting(): Promise<void> {
  api.save(
    aMeeting({
      title: 'Cronograma',
      finalTranscript: transcript,
      speakers: [
        { label: 'Speaker 1', name: 'Ana' },
        { label: 'Speaker 2', name: 'Speaker 2' }
      ],
      summary
    })
  )
  render(<HistoryWindow />)
  await userEvent.click(await screen.findByRole('button', { name: /Cronograma/ }))
  await screen.findByRole('heading', { level: 2, name: 'Cronograma' })
}

const colourOfSegment = (text: string): string | null =>
  screen.getByText(text).closest('li')!.getAttribute('data-speaker-colour')

describe('Speaker colours in a Meeting', () => {
  test('each turn of the transcript carries its Speaker colour, the User graphite', async () => {
    await openMeeting()

    expect(colourOfSegment('Bom dia, vamos revisar o cronograma.')).toBe('1')
    expect(colourOfSegment('Eu mando o relatório.')).toBe('me')
    expect(colourOfSegment('Eu termino a integração até sexta.')).toBe('2')
    expect(colourOfSegment('Ótimo, obrigado.')).toBe('1')
    // An unknown voice gets no colour.
    expect(colourOfSegment('Hum.')).toBeNull()
  })

  test('the Speaker chips show each Speaker in the colour of their turns', async () => {
    await openMeeting()

    const speakers = within(screen.getByRole('list', { name: 'Speakers' }))
    expect(
      speakers
        .getAllByRole('listitem')
        .map((li) => li.querySelector('[data-speaker-colour]')?.getAttribute('data-speaker-colour'))
    ).toEqual(['1', '2'])
  })

  test('Action Item owners are chips in their Speaker colour; "Me" shows as the User', async () => {
    await openMeeting()

    const owners = within(screen.getByRole('region', { name: 'Action Items' }))
      .getAllByText(/./, { selector: '.owner' })
      .map((chip) => [chip.textContent, chip.getAttribute('data-speaker-colour')])
    expect(owners).toEqual([
      ['Marcos', 'me'],
      ['Marcos', 'me'],
      ['speaker 2', '2'],
      // Someone who did not speak: a plain chip.
      ['João', null]
    ])
  })
})

describe('Speaker colours in the floating window', () => {
  test('the User is graphite and the others the first palette colour', async () => {
    const meeting = api.save(
      aMeeting({ source: 'live', stage: 'recording', durationMs: null, title: null })
    )
    api.provisionalTranscripts.set(meeting.id, [
      segment(1, 'Marcos', 'Bom dia, pessoal.', 'microphone'),
      segment(2, 'Others', 'Bom dia!')
    ])
    vi.spyOn(window, 'close').mockImplementation(() => {})

    render(<ProvisionalTranscriptWindow />)

    await screen.findByText('Bom dia, pessoal.')
    expect(colourOfSegment('Bom dia, pessoal.')).toBe('me')
    expect(colourOfSegment('Bom dia!')).toBe('1')
  })
})

describe('Your name in Settings', () => {
  test('starts blank, showing that blank means "Me"', async () => {
    render(<SettingsWindow />)

    const field = await screen.findByRole('textbox', { name: 'Your name' })
    expect(field).toHaveValue('')
    expect(field).toHaveAttribute('placeholder', 'Me')
  })

  test('shows the saved name and saves a new one when the User presses Return', async () => {
    api.settings = { ...api.settings, userName: 'Marcos' }
    render(<SettingsWindow />)

    const field = await screen.findByRole('textbox', { name: 'Your name' })
    await screen.findByDisplayValue('Marcos')
    await userEvent.clear(field)
    await userEvent.type(field, 'Marcos Túlio{Enter}')

    expect(await screen.findByText('Your name was saved')).toBeInTheDocument()
    expect(api.settingsChanges).toEqual([{ userName: 'Marcos Túlio' }])
  })

  test('saves when the User leaves the field, only if it changed', async () => {
    render(<SettingsWindow />)
    const field = await screen.findByRole('textbox', { name: 'Your name' })

    await userEvent.click(field)
    await userEvent.tab()
    expect(api.settingsChanges).toEqual([])

    await userEvent.type(field, 'Ana')
    await userEvent.tab()
    expect(await screen.findByText('Your name was saved')).toBeInTheDocument()
    expect(api.settingsChanges).toEqual([{ userName: 'Ana' }])
  })

  test('shows why a name was refused', async () => {
    render(<SettingsWindow />)
    const field = await screen.findByRole('textbox', { name: 'Your name' })
    api.updateSettingsWillThrow(new Error('Your name can be at most 60 characters long'))

    await userEvent.type(field, 'Ana{Enter}')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save your name: Your name can be at most 60 characters long'
    )
  })

  test('stays disabled when the Settings cannot be loaded', async () => {
    api.getSettings = () => Promise.reject(new Error('engine closed'))
    render(<SettingsWindow />)

    await screen.findByText('Could not load the Settings: engine closed')
    expect(screen.getByRole('textbox', { name: 'Your name' })).toBeDisabled()
  })

  test('changing another Setting never sends your name back', async () => {
    render(<SettingsWindow />)
    const field = await screen.findByRole('textbox', { name: 'Your name' })
    await userEvent.type(field, 'Ana{Enter}')
    await screen.findByText('Your name was saved')

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Search by meaning covers' }),
      'The last 7 days'
    )

    await expect.poll(() => api.settingsChanges.at(-1)).toEqual({ vectorRetentionDays: 7 })
    expect(api.settings.userName).toBe('Ana')
  })
})
