import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Segment, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const transcript: Segment[] = [
  { id: 1, channel: null, speaker: null, startMs: 0, endMs: 4_000, text: 'Bom dia.' },
  { id: 2, channel: null, speaker: null, startMs: 4_000, endMs: 9_000, text: 'Lançamos na sexta.' }
]

const summary = (overrides: Partial<Summary> = {}): Summary => ({
  decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [2] }],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false,
  ...overrides
})

const summarized = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({
    title: 'Daily',
    finalTranscript: transcript,
    summary: summary(),
    summaryTemplate: 'default',
    ...overrides
  })

async function open(meeting: MeetingDetail): Promise<MeetingDetail> {
  api.save(meeting)
  render(<HistoryWindow />)
  const title = meeting.title ?? 'Untitled Meeting'
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(title) }))
  await screen.findByRole('heading', { level: 2, name: title })
  return meeting
}

const picker = (): Promise<HTMLElement> => screen.findByRole('combobox', { name: 'Template' })

describe('the Summary template picker', () => {
  test('shows the Meeting’s template among the built-in ones and Custom', async () => {
    await open(
      summarized({ summaryTemplate: 'stand-up', summary: summary({ template: 'stand-up' }) })
    )

    const menu = await picker()
    expect(menu).toHaveDisplayValue('Stand-up')
    expect(
      within(menu)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual([
      'Default',
      '1:1',
      'Stand-up',
      'Client call',
      'Interview',
      'Custom (write it in Settings)'
    ])
    expect(within(menu).getByRole('option', { name: /Custom/ })).toBeDisabled()
    expect(menu).toHaveAttribute('title', 'What each person will do next, and what blocks them.')
    // Nothing to regenerate: the Summary uses the template shown.
    expect(screen.queryByRole('button', { name: 'Regenerate Summary' })).not.toBeInTheDocument()
  })

  test('a Meeting never summarized shows the default template from Settings', async () => {
    api.settings = { ...api.settings, defaultSummaryTemplate: 'interview' }
    await open(summarized({ summaryTemplate: null, summary: null }))

    expect(await picker()).toHaveDisplayValue('Interview')
  })

  test('picking another template keeps it and offers to regenerate with it', async () => {
    const meeting = await open(summarized())

    await userEvent.selectOptions(await picker(), 'Client call')

    expect(api.summaryTemplateChanges).toEqual([{ meetingId: meeting.id, template: 'client-call' }])
    expect(
      await screen.findByText('Regenerate the Summary to use the Client call template.')
    ).toBeInTheDocument()
    expect(await picker()).toHaveDisplayValue('Client call')
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate Summary' }))
    expect(api.regenerateRequests).toEqual([meeting.id])
  })

  test('a template picked before the window opened still asks for a regeneration', async () => {
    await open(summarized({ summaryTemplate: 'one-on-one' }))

    expect(
      await screen.findByText('Regenerate the Summary to use the 1:1 template.')
    ).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Regenerate Summary' })).toHaveLength(1)
  })

  test('Custom can be picked once its instructions are written', async () => {
    api.settings = { ...api.settings, customSummaryInstructions: 'Foque em riscos.' }
    const meeting = await open(summarized())

    const custom = within(await picker()).getByRole('option', { name: 'Custom' })
    expect(custom).toBeEnabled()
    await userEvent.selectOptions(await picker(), 'Custom')

    expect(api.summaryTemplateChanges).toEqual([{ meetingId: meeting.id, template: 'custom' }])
  })

  test('reads the templates again when the window comes back to the front', async () => {
    await open(summarized())
    expect(within(await picker()).getByRole('option', { name: /Custom/ })).toBeDisabled()

    api.settings = { ...api.settings, customSummaryInstructions: 'Só riscos.' }
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    await waitFor(() =>
      expect(
        within(screen.getByRole('combobox', { name: 'Template' })).getByRole('option', {
          name: 'Custom'
        })
      ).toBeEnabled()
    )
  })

  test('says why the engine refused a template, keeping the one it had', async () => {
    await open(summarized())
    api.summaryTemplateWillThrow(new Error('Meeting not found: gone'))

    await userEvent.selectOptions(await picker(), 'Interview')

    expect(await screen.findByRole('alert')).toHaveTextContent('Meeting not found: gone')
    expect(await picker()).toHaveDisplayValue('Default')
  })

  test('sits next to Generate Summary after a failure', async () => {
    await open(summarized({ summary: null, summaryFailureReason: 'The provider did not answer' }))

    const actions = (await picker()).closest('.summary-actions') as HTMLElement
    expect(within(actions).getByRole('button', { name: 'Generate Summary' })).toBeInTheDocument()
  })

  test('is not shown while summarizing', async () => {
    await open(summarized({ stage: 'summarizing' }))
    expect(screen.queryByRole('combobox', { name: 'Template' })).not.toBeInTheDocument()
  })

  test('is not shown for a Meeting with nothing to summarize', async () => {
    await open(summarized({ finalTranscript: [], summary: null }))
    expect(screen.queryByRole('combobox', { name: 'Template' })).not.toBeInTheDocument()
  })

  test('is not shown when the Settings cannot be read', async () => {
    api.getSettings = async () => {
      throw new Error('The Meeting engine has been closed')
    }
    await open(summarized({ summaryTemplate: 'stand-up' }))

    expect(screen.queryByRole('combobox', { name: 'Template' })).not.toBeInTheDocument()
    // The Summary made with another template still says so, by the template's id.
    expect(
      await screen.findByText('Regenerate the Summary to use the stand-up template.')
    ).toBeInTheDocument()
  })
})

describe('Summary templates in Settings', () => {
  test('the default template applies at once, with what it is for', async () => {
    const user = await renderSettingsPane('Summary')
    const menu = await screen.findByRole('combobox', { name: 'Default template' })
    expect(menu).toHaveDisplayValue('Default')
    expect(within(menu).getByRole('option', { name: /Custom/ })).toBeDisabled()

    await user.selectOptions(menu, 'Stand-up')

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settingsChanges).toEqual([{ defaultSummaryTemplate: 'stand-up' }])
    expect(screen.getByText(/What each person will do next/)).toBeInTheDocument()
  })

  test('custom instructions apply when the field is left, and unlock the Custom template', async () => {
    const user = await renderSettingsPane('Summary')
    const field = await screen.findByRole('textbox', { name: 'Custom instructions' })

    await user.type(field, 'Foque em riscos de prazo.')
    await user.tab()

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settingsChanges).toEqual([
      { customSummaryInstructions: 'Foque em riscos de prazo.' }
    ])
    const menu = screen.getByRole('combobox', { name: 'Default template' })
    expect(within(menu).getByRole('option', { name: 'Custom' })).toBeEnabled()
  })

  test('shows why the engine refused the custom instructions', async () => {
    const user = await renderSettingsPane('Summary')
    api.updateSettingsWillThrow(
      new Error('The custom instructions can be at most 2,000 characters long')
    )
    const field = await screen.findByRole('textbox', { name: 'Custom instructions' })

    await user.type(field, 'Longo demais')
    await user.tab()

    expect(await screen.findByRole('alert')).toHaveTextContent('at most 2,000 characters')
    expect(field).toHaveAttribute('aria-invalid', 'true')
  })
})
