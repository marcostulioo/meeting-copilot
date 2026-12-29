import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Answer, Citation, MeetingDetail } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  // Questions go to OpenRouter, which has a key, unless a test says otherwise.
  api.settings = { ...api.settings, openRouterApiKey: 'saved' }
  window.meetingCopilot = api
})

const planning = (overrides: Partial<MeetingDetail> = {}) =>
  api.save(
    aMeeting({
      title: 'Sprint planning',
      finalTranscript: [
        { id: 1, channel: null, speaker: null, startMs: 0, endMs: 4_000, text: 'Bom dia a todos.' },
        {
          id: 2,
          channel: null,
          speaker: 'Speaker 2',
          startMs: 83_000,
          endMs: 88_000,
          text: 'Eu corrijo o login até quarta-feira.'
        }
      ],
      ...overrides
    })
  )

const citationOf = (meeting: MeetingDetail, segmentIndex: number): Citation => {
  const segment = meeting.finalTranscript[segmentIndex]
  return {
    meetingId: meeting.id,
    meetingTitle: meeting.title,
    meetingCreatedAt: meeting.createdAt,
    segmentId: segment.id,
    startMs: segment.startMs,
    speaker: segment.speaker,
    text: segment.text
  }
}

const answered = (claims: { text: string; citations: Citation[] }[]): Answer => ({
  kind: 'answered',
  claims,
  windowDays: 30,
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash'
})

async function openAsk(): Promise<void> {
  const sidebar = await screen.findByRole('navigation', { name: 'Sidebar' })
  await userEvent.click(within(sidebar).getByRole('button', { name: 'Ask' }))
}

async function ask(question: string): Promise<void> {
  await userEvent.type(screen.getByRole('textbox', { name: 'Question' }), question)
  await userEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Ask' }))
}

const answers = () => screen.getByRole('list', { name: 'Questions and Answers' })

describe('asking about recent Meetings', () => {
  test('shows the Answer, each claim with Citations that open the Meeting at the Segment', async () => {
    const meeting = planning()
    api.answerWith(async () =>
      answered([
        { text: 'O Bruno corrige o login até quarta-feira.', citations: [citationOf(meeting, 1)] }
      ])
    )
    render(<HistoryWindow />)
    await openAsk()

    await ask('Quem vai corrigir o login?')

    const entry = within(answers()).getAllByRole('listitem')[0]
    expect(entry).toHaveTextContent('Quem vai corrigir o login?')
    expect(entry).toHaveTextContent('O Bruno corrige o login até quarta-feira.')
    expect(entry).toHaveTextContent(
      'Answered by OpenRouter (deepseek/deepseek-v4.1-flash) from Meetings of the last 30 days'
    )
    expect(api.questions).toEqual([{ question: 'Quem vai corrigir o login?', scope: undefined }])

    await userEvent.click(
      within(entry).getByRole('button', { name: 'Open “Sprint planning” at 1:23' })
    )

    await screen.findByRole('heading', { name: 'Sprint planning' })
    const segment = screen.getByText('Eu corrijo o login até quarta-feira.')
    expect(segment).toHaveAttribute('aria-current', 'true')
  })

  test('keeps the Questions and Answers while the window is open, newest first', async () => {
    const meeting = planning()
    api.answerWith(async (question) =>
      answered([{ text: `Resposta a: ${question}`, citations: [citationOf(meeting, 1)] }])
    )
    render(<HistoryWindow />)
    await openAsk()
    await ask('Primeira pergunta?')
    await within(answers()).findByText('Resposta a: Primeira pergunta?')
    await ask('Segunda pergunta?')
    await within(answers()).findByText('Resposta a: Segunda pergunta?')

    // A Citation opens the Meeting; "‹ Questions" in the toolbar shows them again.
    await userEvent.click(
      within(answers()).getAllByRole('button', { name: /Open “Sprint planning”/ })[0]
    )
    await screen.findByRole('heading', { name: 'Sprint planning' })
    await userEvent.click(screen.getByRole('button', { name: 'Back to Questions' }))

    const questions = [...answers().querySelectorAll('.question')].map((q) => q.textContent)
    expect(questions).toEqual(['Segunda pergunta?', 'Primeira pergunta?'])
    expect(screen.getByRole('textbox', { name: 'Question' })).toHaveValue('')
  })

  test('says it did not find it, how far back it looked, and whether anything was sent', async () => {
    planning()
    render(<HistoryWindow />)
    await openAsk()

    api.answerWith(async () => ({ kind: 'not-found', reason: 'nothing-relevant', windowDays: 14 }))
    await ask('Quem ganhou o campeonato?')
    expect(
      await within(answers()).findByText(
        'I didn’t find that in your Meetings from the last 14 days. Nothing was sent to the Summary provider.'
      )
    ).toBeVisible()

    api.answerWith(async () => ({ kind: 'not-found', reason: 'unsupported', windowDays: 30 }))
    await ask('Qual é a senha do Wi-Fi?')
    expect(
      await within(answers()).findByText(
        'I didn’t find that in your Meetings from the last 30 days.'
      )
    ).toBeVisible()

    api.answerWith(async () => ({ kind: 'not-found', reason: 'no-recent-meetings', windowDays: 7 }))
    await ask('O que decidimos?')
    expect(
      await within(answers()).findByText('No Meetings from the last 7 days to look in.')
    ).toBeVisible()
  })

  test.each([
    [
      'meeting-in-progress',
      'A Meeting is being recorded. Questions work again once it is processed: search by meaning, which picks the passages to send, never runs beside a Meeting. Nothing was sent to the Summary provider.'
    ],
    [
      'processing',
      'A Meeting is being processed. Questions work again once it is ready: search by meaning, which picks the passages to send, never runs beside a Meeting. Nothing was sent to the Summary provider.'
    ],
    [
      'indexing',
      'A recent Meeting is still being prepared for search by meaning, which picks the passages to send. Try again in a moment. Nothing was sent to the Summary provider.'
    ],
    [
      'timed-out',
      'Search by meaning, which picks the passages to send, took too long to start. Try again in a moment. Nothing was sent to the Summary provider.'
    ],
    [
      'failed',
      'Search by meaning, which picks the passages to send, failed. Try again; if it keeps failing, reopen Meeting Copilot. Nothing was sent to the Summary provider.'
    ]
  ] as const)(
    'says why it could not look when search by meaning cannot run (%s), and asks again',
    async (reason, message) => {
      const meeting = planning()
      const clients = api.saveFolder('Clients')
      planning({ folder: clients })
      api.answerWith(async () => ({ kind: 'unavailable', reason }))
      render(<HistoryWindow />)
      await userEvent.click(
        await within(screen.getByRole('navigation', { name: 'Sidebar' })).findByRole('button', {
          name: /Clients/
        })
      )
      await openAsk()
      await ask('Quem vai corrigir o login?')

      const entry = within(answers()).getAllByRole('listitem')[0]
      expect(await within(entry).findByText(message)).toBeVisible()

      api.answerWith(async () =>
        answered([{ text: 'O Bruno corrige o login.', citations: [citationOf(meeting, 1)] }])
      )
      await userEvent.click(within(entry).getByRole('button', { name: 'Try again' }))

      expect(await within(entry).findByText('O Bruno corrige o login.')).toBeVisible()
      expect(within(answers()).getAllByRole('listitem')).toHaveLength(2) // the entry and its claim
      expect(api.questions).toEqual([
        { question: 'Quem vai corrigir o login?', scope: { folderId: clients.id } },
        { question: 'Quem vai corrigir o login?', scope: { folderId: clients.id } }
      ])
    }
  )

  test('says how to get the search by meaning model, with nothing to try again until then', async () => {
    planning()
    api.answerWith(async () => ({ kind: 'unavailable', reason: 'model-missing' }))
    render(<HistoryWindow />)
    await openAsk()

    await ask('Quem vai corrigir o login?')

    expect(
      await within(answers()).findByText(
        'Questions need the search by meaning model, which is not on this Mac. Download it in setup, then reopen Meeting Copilot. Nothing was sent to the Summary provider.'
      )
    ).toBeVisible()
    expect(within(answers()).queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  test('asks within the Folder shown and says so', async () => {
    const clients = api.saveFolder('Clients')
    planning({ folder: clients })
    render(<HistoryWindow />)
    await userEvent.click(
      await within(screen.getByRole('navigation', { name: 'Sidebar' })).findByRole('button', {
        name: /Clients/
      })
    )
    await openAsk()

    expect(screen.getByText(/Asking in Clients/)).toBeVisible()
    await ask('O que o cliente pediu?')

    expect(api.questions).toEqual([
      { question: 'O que o cliente pediu?', scope: { folderId: clients.id } }
    ])
  })

  test('shows that it is looking, and lets one Question be asked at a time', async () => {
    planning()
    const held = api.holdAnswers()
    render(<HistoryWindow />)
    await openAsk()

    await ask('Quem vai corrigir o login?')

    expect(within(answers()).getByRole('status')).toHaveTextContent(
      'Looking through your recent Meetings…'
    )
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Ask' })).toBeDisabled()
    await act(async () => held.release())
    expect(
      await within(answers()).findByText(
        'I didn’t find that in your Meetings from the last 30 days.'
      )
    ).toBeVisible()
  })

  test('shows why a Question could not be answered, with a way to Settings', async () => {
    planning()
    api.answerWith(async () => {
      throw new Error(
        "Error invoking remote method 'meetings:ask': Error: The provider answered HTTP 402: Insufficient credits"
      )
    })
    render(<HistoryWindow />)
    await openAsk()

    await ask('Quem vai corrigir o login?')

    expect(await within(answers()).findByRole('alert')).toHaveTextContent(
      'Could not answer: The provider answered HTTP 402: Insufficient credits'
    )
    await userEvent.click(within(answers()).getByRole('button', { name: 'Open Settings' }))
    expect(api.openSettingsCount).toBe(1)
  })

  test('explains that asking needs an OpenRouter API key or Ollama, and points to Settings', async () => {
    planning()
    api.settings = { ...api.settings, openRouterApiKey: 'missing' }
    render(<HistoryWindow />)
    await openAsk()

    expect(
      await screen.findByText(
        'Questions are answered by the Summary provider. Add an OpenRouter API key in Settings, or choose Ollama, to ask.'
      )
    ).toBeVisible()
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Ask' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Open Settings' }))
    expect(api.openSettingsCount).toBe(1)

    // The User saved a key in the Settings window and came back.
    api.settings = { ...api.settings, openRouterApiKey: 'saved' }
    await act(async () => window.dispatchEvent(new Event('focus')))
    await userEvent.type(screen.getByRole('textbox', { name: 'Question' }), 'Quem?')
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Ask' })).toBeEnabled()
  })

  test.each([
    [{ groqApiKey: 'saved' as const, groqZdrConfirmed: false }],
    [{ groqApiKey: 'missing' as const, groqZdrConfirmed: true }]
  ])(
    'with Groq, asking waits for its key and the Zero Data Retention confirmation (%j)',
    async (groq) => {
      planning()
      api.settings = { ...api.settings, summaryProvider: 'groq', ...groq }
      render(<HistoryWindow />)
      await openAsk()

      expect(
        await screen.findByText(
          'Questions are answered by the Summary provider. Add a Groq API key and confirm Zero Data Retention in Settings, or choose Ollama, to ask.'
        )
      ).toBeVisible()
      expect(within(screen.getByRole('main')).getByRole('button', { name: 'Ask' })).toBeDisabled()
    }
  )

  test('names Groq as where the passages go once it is set up', async () => {
    planning()
    api.settings = {
      ...api.settings,
      summaryProvider: 'groq',
      groqApiKey: 'environment',
      groqZdrConfirmed: true
    }
    render(<HistoryWindow />)
    await openAsk()

    expect(
      await screen.findByText(
        'Ask about your Meetings from the last 30 days. Only the passages that match are sent to Groq, and Questions are not saved.'
      )
    ).toBeVisible()
    expect(screen.queryByText(/Add a Groq API key/)).not.toBeInTheDocument()
  })

  test('says what is sent and that nothing is kept', async () => {
    planning()
    api.settings = { ...api.settings, summaryProvider: 'ollama', vectorRetentionDays: 14 }
    render(<HistoryWindow />)
    await openAsk()

    expect(
      await screen.findByText(
        'Ask about your Meetings from the last 14 days. Only the passages that match are sent to Ollama, and Questions are not saved.'
      )
    ).toBeVisible()
  })
})
