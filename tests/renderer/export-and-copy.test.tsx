import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import type { MeetingDetail, Summary } from '../../src/engine/types'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const summary: Summary = {
  decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [1] }],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false
}

const summarized = (overrides: Partial<MeetingDetail> = {}): MeetingDetail =>
  aMeeting({
    title: 'Lançamento',
    finalTranscript: [
      { id: 1, channel: null, speaker: null, startMs: 0, endMs: 3_000, text: 'Sexta, então.' }
    ],
    summary,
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

/** Chooses an item of the detail's More menu. */
async function fromMoreMenu(id: string): Promise<void> {
  api.chooseFromMenu(id)
  await userEvent.click(screen.getByRole('button', { name: 'More' }))
}

/** Whether an item of the last More menu could be chosen. */
const moreItem = (label: string) =>
  api.contextMenus.at(-1)!.find((item) => 'label' in item && item.label === label)

describe('exporting a Meeting', () => {
  test('saves it where the User chose and says where', async () => {
    const meeting = await open(summarized())
    api.exportWillSaveTo('/Users/me/Notes/2026-12-20 1530 Lançamento.md')

    await userEvent.click(screen.getByRole('button', { name: 'Export…' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Exported to /Users/me/Notes/2026-12-20 1530 Lançamento.md'
    )
    expect(api.exports).toEqual([meeting.id])
  })

  test('says nothing when the User cancels the save dialog', async () => {
    await open(summarized())
    api.exportWillSaveTo(null)

    await userEvent.click(screen.getByRole('button', { name: 'Export…' }))

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(api.exports).toEqual([])
  })

  test('shows why an export failed', async () => {
    await open(summarized())
    api.exportWillThrow(new Error('EACCES: permission denied'))

    await userEvent.click(screen.getByRole('button', { name: 'Export…' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not export: EACCES: permission denied'
    )
  })

  test('waits for the Meeting to be transcribed', async () => {
    await open(aMeeting({ title: 'Em andamento', stage: 'transcribing' }))

    expect(screen.getByRole('button', { name: 'Export…' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(moreItem('Copy Final Transcript')).toMatchObject({ enabled: false })
    expect(moreItem('Copy Summary')).toMatchObject({ enabled: false })
  })
})

describe('copying a Meeting', () => {
  test('puts the Summary on the clipboard', async () => {
    const meeting = await open(summarized())

    await fromMoreMenu('copy-summary')

    expect(await screen.findByRole('status')).toHaveTextContent('Summary copied')
    expect(api.clipboard).toEqual([{ meetingId: meeting.id, part: 'summary' }])
  })

  test('puts the Final Transcript on the clipboard', async () => {
    const meeting = await open(summarized())

    await fromMoreMenu('copy-transcript')

    expect(await screen.findByRole('status')).toHaveTextContent('Final Transcript copied')
    expect(api.clipboard).toEqual([{ meetingId: meeting.id, part: 'transcript' }])
  })

  test('offers only what the Meeting has', async () => {
    await open(summarized({ summary: null }))
    await userEvent.click(screen.getByRole('button', { name: 'More' }))

    expect(moreItem('Copy Summary')).toMatchObject({ enabled: false })
    expect(moreItem('Copy Final Transcript')).toMatchObject({ enabled: true })
    expect(screen.getByRole('button', { name: 'Export…' })).toBeEnabled()
  })

  test('shows why copying failed', async () => {
    await open(summarized())
    api.copyWillThrow(new Error('This Meeting has no Summary to copy'))

    await fromMoreMenu('copy-summary')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not copy: This Meeting has no Summary to copy'
    )
  })
})

describe('the auto-export control in the Settings window', () => {
  const checkbox = (): HTMLElement =>
    screen.getByRole('checkbox', { name: 'Export each Meeting after its Summary' })

  test('starts off with no folder', async () => {
    await renderSettingsPane('General')

    expect(await screen.findByRole('checkbox', { name: /Export each Meeting/ })).not.toBeChecked()
    expect(screen.queryByText(/Exporting to/)).not.toBeInTheDocument()
  })

  test('shows the saved setting', async () => {
    api.exportSettings = { autoExport: true, folder: '/Users/me/Vault' }
    await renderSettingsPane('General')

    await screen.findByText('Exporting to /Users/me/Vault')
    expect(checkbox()).toBeChecked()
  })

  test('asks for a folder the first time it is turned on', async () => {
    await renderSettingsPane('General')
    api.folderPickerWillReturn('/Users/me/Vault')

    await userEvent.click(await screen.findByRole('checkbox', { name: /Export each Meeting/ }))

    expect(await screen.findByText('Exporting to /Users/me/Vault')).toBeInTheDocument()
    expect(checkbox()).toBeChecked()
    expect(api.exportSettings).toEqual({ autoExport: true, folder: '/Users/me/Vault' })
    expect(await findSaved()).toHaveTextContent('Saved')
  })

  test('stays off when the User cancels the folder picker', async () => {
    await renderSettingsPane('General')
    api.folderPickerWillReturn(null)

    await userEvent.click(await screen.findByRole('checkbox', { name: /Export each Meeting/ }))

    expect(checkbox()).not.toBeChecked()
    expect(api.exportSettings).toEqual({ autoExport: false, folder: null })
  })

  test('turns off and on again keeping the folder', async () => {
    api.exportSettings = { autoExport: true, folder: '/Users/me/Vault' }
    await renderSettingsPane('General')
    await screen.findByText('Exporting to /Users/me/Vault')

    await userEvent.click(checkbox())
    expect(api.exportSettings).toEqual({ autoExport: false, folder: '/Users/me/Vault' })
    expect(checkbox()).not.toBeChecked()
    expect(screen.queryByText(/Exporting to/)).not.toBeInTheDocument()

    api.folderPickerWillReturn('/somewhere/else')
    await userEvent.click(checkbox())
    expect(await screen.findByText('Exporting to /Users/me/Vault')).toBeInTheDocument()
    expect(api.exportSettings).toEqual({ autoExport: true, folder: '/Users/me/Vault' })
  })

  test('lets the User change the folder', async () => {
    api.exportSettings = { autoExport: true, folder: '/Users/me/Vault' }
    await renderSettingsPane('General')
    await screen.findByText('Exporting to /Users/me/Vault')
    api.folderPickerWillReturn('/Users/me/Obsidian')

    await userEvent.click(screen.getByRole('button', { name: 'Change folder…' }))

    expect(await screen.findByText('Exporting to /Users/me/Obsidian')).toBeInTheDocument()
    expect(api.exportSettings).toEqual({ autoExport: true, folder: '/Users/me/Obsidian' })
  })

  test('keeps the folder when the User cancels changing it', async () => {
    api.exportSettings = { autoExport: true, folder: '/Users/me/Vault' }
    await renderSettingsPane('General')
    await screen.findByText('Exporting to /Users/me/Vault')
    api.folderPickerWillReturn(null)

    await userEvent.click(screen.getByRole('button', { name: 'Change folder…' }))

    expect(screen.getByText('Exporting to /Users/me/Vault')).toBeInTheDocument()
    expect(api.exportSettings).toEqual({ autoExport: true, folder: '/Users/me/Vault' })
  })

  test('shows why the setting could not be saved', async () => {
    await renderSettingsPane('General')
    api.folderPickerWillReturn('relative/folder')
    api.exportSettingsWillThrow(new Error('The export folder must be an absolute path'))

    await userEvent.click(await screen.findByRole('checkbox', { name: /Export each Meeting/ }))

    expect(
      await screen.findByText(/The export folder must be an absolute path/)
    ).toBeInTheDocument()
    expect(checkbox()).not.toBeChecked()
  })

  test('is no longer in the history window', async () => {
    render(<HistoryWindow />)
    await screen.findByText(/No Meetings yet/)

    expect(screen.queryByRole('checkbox', { name: /Export each Meeting/ })).not.toBeInTheDocument()
  })
})

describe('auto-export failures in the history window', () => {
  test('reports a Meeting that could not be exported automatically', async () => {
    api.save(aMeeting({ id: 'retro', title: 'Retro' }))
    render(<HistoryWindow />)
    await screen.findByRole('button', { name: /Retro/ })

    act(() =>
      api.emit({
        type: 'meeting-export-failed',
        meetingId: 'retro',
        reason: "ENOENT: no such file or directory, open '/Volumes/Drive/Retro.md'"
      })
    )

    expect(
      await screen.findByText(
        "Auto-export of “Retro” failed: ENOENT: no such file or directory, open '/Volumes/Drive/Retro.md'"
      )
    ).toBeInTheDocument()
  })

  test('clears that report once a later auto-export works', async () => {
    api.save(aMeeting({ id: 'retro', title: 'Retro' }))
    render(<HistoryWindow />)
    await screen.findByRole('button', { name: /Retro/ })
    act(() => api.emit({ type: 'meeting-export-failed', meetingId: 'retro', reason: 'EACCES' }))
    await screen.findByText(/Auto-export of “Retro” failed/)

    act(() =>
      api.emit({ type: 'meeting-exported', meetingId: 'retro', filePath: '/Users/me/Retro.md' })
    )

    expect(screen.queryByText(/Auto-export of “Retro” failed/)).not.toBeInTheDocument()
  })
})
