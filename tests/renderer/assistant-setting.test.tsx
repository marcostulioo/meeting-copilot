import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { FakeMeetingCopilotApi } from './fake-api'
import { renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const section = async (): Promise<HTMLElement> =>
  screen.findByRole('region', { name: 'Use your Meetings in an assistant' })

describe('the assistant (MCP) section of Settings', () => {
  test('shows the configuration to paste into the assistant and copies it', async () => {
    const user = userEvent.setup()
    await renderSettingsPane('Assistant')
    const assistant = await section()

    expect((await within(assistant).findByText(/"mcpServers"/)).textContent).toBe(
      api.assistantConfig
    )
    expect(within(assistant).getByText(/claude_desktop_config\.json/)).toBeInTheDocument()

    await user.click(within(assistant).getByRole('button', { name: 'Copy configuration' }))

    expect(api.assistantConfigCopies).toBe(1)
    expect(await within(assistant).findByRole('status')).toHaveTextContent('Copied')
  })

  test("warns that what the assistant reads follows the assistant's data policy", async () => {
    await renderSettingsPane('Assistant')
    const assistant = await section()

    expect(within(assistant).getByText(/assistant's own data policy/)).toBeInTheDocument()
    expect(
      within(assistant).getByText(/not the OpenRouter zero-retention guarantee/)
    ).toBeInTheDocument()
    expect(within(assistant).getByText(/read-only/)).toBeInTheDocument()
  })

  test('warns when the paths in the configuration will not last', async () => {
    api.assistantConfigWarning = 'Meeting Copilot is running from its disk image: move it.'
    await renderSettingsPane('Assistant')
    const assistant = await section()

    expect(await within(assistant).findByText(/running from its disk image/)).toBeInTheDocument()
  })

  test('says what went wrong when the configuration cannot be loaded', async () => {
    api.assistantConfigWillThrow(new Error('no server build'))
    await renderSettingsPane('Assistant')
    const assistant = await section()

    expect(await within(assistant).findByRole('alert')).toHaveTextContent(
      'Could not load the configuration: no server build'
    )
    expect(within(assistant).queryByRole('button', { name: 'Copy configuration' })).toBeNull()
  })

  test('says when copying failed', async () => {
    const user = userEvent.setup()
    api.copyAssistantConfigWillThrow(new Error('clipboard busy'))
    await renderSettingsPane('Assistant')
    const assistant = await section()

    await user.click(await within(assistant).findByRole('button', { name: 'Copy configuration' }))

    expect(await within(assistant).findByRole('alert')).toHaveTextContent(
      'Could not copy: clipboard busy'
    )
  })
})
