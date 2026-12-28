import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { ActionItem, Segment, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const transcript: Segment[] = [
  { id: 1, channel: null, speaker: null, startMs: 0, endMs: 4_000, text: 'Bom dia.' },
  { id: 2, channel: null, speaker: null, startMs: 4_000, endMs: 8_000, text: 'A Ana prepara.' }
]

const action = (text: string, done = false): ActionItem => ({
  text,
  owner: null,
  dueDate: null,
  evidenceSegmentIds: [2],
  done
})

const summary = (actionItems: ActionItem[]): Summary => ({
  decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [2] }],
  actionItems,
  openQuestions: [{ text: 'O suporte estará pronto?', evidenceSegmentIds: [2] }],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false
})

async function open(actionItems: ActionItem[]): Promise<void> {
  api.save(
    aMeeting({
      id: 'm1',
      title: 'Lançamento',
      finalTranscript: transcript,
      summary: summary(actionItems)
    })
  )
  render(<HistoryWindow />)
  await userEvent.click(await screen.findByRole('button', { name: /Lançamento/ }))
  await screen.findByRole('heading', { level: 2, name: 'Lançamento' })
}

const actionItems = () => within(screen.getByRole('region', { name: 'Action Items' }))

describe('Action Item checkboxes in the Summary', () => {
  test('each Action Item has a checkbox named by its text, checked when it is done', async () => {
    await open([action('Preparar o release notes'), action('Avisar o suporte', true)])

    expect(
      actionItems().getByRole('checkbox', { name: 'Preparar o release notes' })
    ).not.toBeChecked()
    expect(actionItems().getByRole('checkbox', { name: 'Avisar o suporte' })).toBeChecked()
    expect(item('Avisar o suporte')).toHaveAttribute('data-done', 'true')
  })

  test('Decisions and Open Questions have no checkbox', async () => {
    await open([action('Preparar o release notes')])

    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    expect(
      within(screen.getByRole('region', { name: 'Decisions' })).queryByRole('checkbox')
    ).toBeNull()
  })

  test('clicking checks an item off in the Meeting, and clicking again opens it', async () => {
    await open([action('Preparar o release notes'), action('Avisar o suporte')])
    const box = actionItems().getByRole('checkbox', { name: 'Avisar o suporte' })

    await userEvent.click(box)
    expect(box).toBeChecked()
    expect(api.actionItemChanges).toEqual([
      { meetingId: 'm1', text: 'Avisar o suporte', done: true }
    ])
    expect((await api.getMeeting('m1'))!.summary!.actionItems[1].done).toBe(true)

    await userEvent.click(actionItems().getByRole('checkbox', { name: 'Avisar o suporte' }))
    expect(actionItems().getByRole('checkbox', { name: 'Avisar o suporte' })).not.toBeChecked()
    expect(api.actionItemChanges.at(-1)).toEqual({
      meetingId: 'm1',
      text: 'Avisar o suporte',
      done: false
    })
  })

  test('works from the keyboard: Tab to it and press Space', async () => {
    await open([action('Preparar o release notes')])
    const box = actionItems().getByRole('checkbox', { name: 'Preparar o release notes' })

    box.focus()
    await userEvent.keyboard(' ')

    expect(actionItems().getByRole('checkbox', { name: 'Preparar o release notes' })).toBeChecked()
    expect(api.actionItemChanges).toEqual([
      { meetingId: 'm1', text: 'Preparar o release notes', done: true }
    ])
  })

  test('goes back and says why when the engine refuses', async () => {
    await open([action('Preparar o release notes')])
    api.actionItemDoneWillThrow(
      new Error('This Action Item is no longer in the Summary: regenerated meanwhile?')
    )

    await userEvent.click(actionItems().getByRole('checkbox', { name: 'Preparar o release notes' }))

    expect(
      await screen.findByText(/This Action Item is no longer in the Summary/)
    ).toBeInTheDocument()
    expect(
      actionItems().getByRole('checkbox', { name: 'Preparar o release notes' })
    ).not.toBeChecked()
  })
})

/** An Action Item's row, by its text. */
const item = (text: string): HTMLElement => actionItems().getByText(text).closest('li')!
