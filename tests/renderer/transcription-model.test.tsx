import { act, render, screen, within } from '@testing-library/react'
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

describe('the transcription model in Settings', () => {
  test('lists the known models with their size, memory, speed and accuracy, the default picked', async () => {
    await renderSettingsPane('Transcription')

    const models = await screen.findByRole('group', { name: 'Transcription model' })
    expect(within(models).getByRole('radio', { name: /Large v3 Turbo \(q5_0\)/ })).toBeChecked()
    expect(within(models).getByRole('radio', { name: /Small/ })).not.toBeChecked()
    expect(within(models).getByText(/Large v3 Turbo \(q5_0\).*default/)).toBeInTheDocument()
    const small = within(models).getByRole('radio', { name: /Small/ }).closest('label')!
    expect(small).toHaveTextContent('465 MB download')
    expect(small).toHaveTextContent('~830 MB of memory')
    expect(small).toHaveTextContent('~29× real time')
    expect(small).toHaveTextContent('11.2% WER')
  })

  test('a model that is not downloaded cannot be picked, and says how to download it', async () => {
    await renderSettingsPane('Transcription')

    const models = await screen.findByRole('group', { name: 'Transcription model' })
    const turbo = within(models).getByRole('radio', { name: /^Large v3 Turbo ·/ })
    expect(turbo).toBeDisabled()
    expect(
      within(models).getByText('npm run setup:models -- --whisper ggml-large-v3-turbo.bin')
    ).toBeInTheDocument()
  })

  test('picking a model applies it at once', async () => {
    const user = await renderSettingsPane('Transcription')

    await user.click(await screen.findByRole('radio', { name: /Small/ }))

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settingsChanges).toEqual([{ transcriptionModel: 'ggml-small.bin' }])
    expect(screen.getByRole('radio', { name: /Small/ })).toBeChecked()
  })

  test('a refused model says why and keeps the model applied before', async () => {
    const user = await renderSettingsPane('Transcription')
    api.updateSettingsWillThrow(
      new Error('The transcription model ggml-small.bin is not downloaded')
    )

    await user.click(await screen.findByRole('radio', { name: /Small/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent('is not downloaded')
    expect(screen.getByRole('radio', { name: /Large v3 Turbo \(q5_0\)/ })).toBeChecked()
  })

  test('a model picked earlier is shown picked', async () => {
    api.settings = { ...api.settings, transcriptionModel: 'ggml-small.bin' }
    await renderSettingsPane('Transcription')

    expect(await screen.findByRole('radio', { name: /Small/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Large v3 Turbo \(q5_0\)/ })).not.toBeChecked()
  })
})

const segment = (id: number, speaker: string, text: string): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs: id * 4_000,
  endMs: id * 4_000 + 3_000,
  text
})

const summary = (overrides: Partial<Summary> = {}): Summary => ({
  decisions: [{ text: 'Começar já', evidenceSegmentIds: [2] }],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false,
  ...overrides
})

/** A recorded Meeting whose audio is kept, so it can be transcribed again. */
const keptMeeting = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({
    source: 'live',
    title: 'Client call',
    audioKeptAt: '2026-12-20T15:00:00.000Z',
    finalTranscript: [segment(1, 'Me', 'Bom dia.'), segment(2, 'Speaker 1', 'Tudo ótimo.')],
    summary: summary(),
    ...overrides
  })

async function open(meeting: MeetingDetail): Promise<MeetingDetail> {
  api.save(meeting)
  render(<HistoryWindow />)
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(meeting.title!) }))
  await screen.findByRole('heading', { name: meeting.title! })
  return meeting
}

describe('re-transcribing a Meeting', () => {
  /** Opens the More menu, choosing `choice` in it (null: dismissed), and returns its items. */
  async function moreMenu(choice: string | null = null) {
    api.chooseFromMenu(choice)
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    return api.contextMenus.at(-1)!
  }

  test('asks first with a native sheet, then transcribes it again and shows the progress', async () => {
    const meeting = await open(keptMeeting())

    await moreMenu('retranscribe')

    expect(api.confirmations).toEqual([
      expect.objectContaining({
        message: 'Transcribe this Meeting again?',
        detail: expect.stringMatching(/current transcription model, Vocabulary/),
        confirm: 'Transcribe Again'
      })
    ])
    expect(api.retranscribeRequests).toEqual([meeting.id])
    expect(await screen.findByText('Producing the Final Transcript…')).toBeInTheDocument()
  })

  test('canceling keeps the Meeting as it is', async () => {
    await open(keptMeeting())
    api.confirmWill(false)

    await moreMenu('retranscribe')

    expect(api.retranscribeRequests).toEqual([])
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  test('is not offered when the audio was not kept', async () => {
    await open(keptMeeting({ audioKeptAt: null }))

    const items = await moreMenu()
    expect(items).not.toContainEqual(expect.objectContaining({ id: 'retranscribe' }))
  })

  test('is not offered while the Meeting is being worked on', async () => {
    await open(keptMeeting({ stage: 'summarizing' }))

    const items = await moreMenu()
    expect(items).toContainEqual({
      id: 'retranscribe',
      label: 'Transcribe Again…',
      enabled: false,
      symbol: 'arrow.clockwise'
    })
  })

  test('shows why the engine refused it', async () => {
    await open(keptMeeting())
    api.retranscribeWillThrow(
      new Error("This Meeting's audio was not kept, so it cannot be transcribed again.")
    )

    await moreMenu('retranscribe')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Could not transcribe it again: This Meeting's audio was not kept, so it cannot be transcribed again."
    )
  })

  test('says why the last attempt did not finish, the Final Transcript being kept', async () => {
    await open(keptMeeting({ failureReason: 'Could not transcribe it again: out of memory' }))

    expect(screen.getByText(/Could not transcribe it again: out of memory/)).toHaveTextContent(
      'The Final Transcript you see is the previous one.'
    )
  })

  test('a reason that ends a sentence is not followed by a second period', async () => {
    await open(
      keptMeeting({
        failureReason: 'Could not transcribe it again: Whisper model not found. Download it.'
      })
    )

    expect(screen.getByText(/Whisper model not found/)).toHaveTextContent(
      'Whisper model not found. Download it. The Final Transcript you see is the previous one.'
    )
  })

  test('a stale Summary offers to be regenerated from the new Final Transcript', async () => {
    const meeting = await open(keptMeeting({ summary: summary({ stale: true }) }))

    expect(
      screen.getByText('Regenerate the Summary to use the new Final Transcript.')
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate Summary' }))

    expect(api.regenerateRequests).toEqual([meeting.id])
  })

  test('a stale Summary and a rename are both named in the offer', async () => {
    await open(keptMeeting({ summary: summary({ stale: true }) }))

    await userEvent.click(screen.getByRole('button', { name: 'Rename Speaker 1' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Name for Speaker 1' }), 'Ana{Enter}')

    expect(
      await screen.findByText(
        'Regenerate the Summary to use the new Final Transcript and the new Speaker names.'
      )
    ).toBeInTheDocument()
  })

  test('the new Final Transcript appears once the engine is done', async () => {
    const meeting = await open(keptMeeting())
    await moreMenu('retranscribe')
    await screen.findByText('Producing the Final Transcript…')

    api.save({
      ...meeting,
      stage: 'ready',
      finalTranscript: [segment(3, 'Me', 'Bom dia!')],
      summary: summary({ stale: true, decisions: [] })
    })
    act(() => api.emit({ type: 'meeting-stage-changed', meetingId: meeting.id, stage: 'ready' }))

    expect(await screen.findByText('Bom dia!')).toBeInTheDocument()
    expect(screen.queryByText('Tudo ótimo.')).not.toBeInTheDocument()
  })
})
