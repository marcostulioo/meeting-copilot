import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'
import { aMeeting, FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

/** How Electron's `ipcRenderer.invoke` rejects when the main process handler throws `error`. */
const fromMainProcess = (channel: string, error: Error): Error =>
  new Error(`Error invoking remote method '${channel}': ${String(error)}`)

describe('errors from the main process', () => {
  test("show the engine's own message, without Electron's prefix", async () => {
    api.save(aMeeting({ title: 'Sprint planning' }))
    api.searchWillThrow(fromMainProcess('meetings:search', new Error('database is locked')))
    render(<HistoryWindow />)

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search Meetings' }), 'orça')

    expect(await screen.findByText(/Search failed/)).toHaveTextContent(
      /^Search failed: database is locked$/
    )
  })

  test('drop the name of the error class too, whichever it is', async () => {
    const user = userEvent.setup()
    api.updateSettingsWillThrow(
      fromMainProcess('settings:update', new TypeError('The Ollama model cannot be blank'))
    )
    render(<SettingsWindow />)

    await user.click(await screen.findByRole('radio', { name: /Ollama/ }))
    await user.clear(screen.getByRole('textbox', { name: 'Model' }))
    await user.type(screen.getByRole('textbox', { name: 'Model' }), 'x')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/^The Ollama model cannot be blank$/)
  })

  test('keep a message that did not cross the bridge as it is', async () => {
    api.save(aMeeting({ title: 'Sprint planning' }))
    api.searchWillThrow(new Error("Error: the word 'Error invoking' stays"))
    render(<HistoryWindow />)

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search Meetings' }), 'orça')

    expect(await screen.findByText(/Search failed/)).toHaveTextContent(
      "Search failed: Error: the word 'Error invoking' stays"
    )
  })
})
