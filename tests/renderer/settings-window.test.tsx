import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'
import { FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

/** The sidebar rows marked selected: always exactly the open pane. */
const selectedTabs = (): string[] =>
  screen
    .getAllByRole('tab')
    .filter((tab) => tab.getAttribute('aria-selected') === 'true')
    .map((tab) => tab.textContent ?? '')

describe('the Settings window', () => {
  test('has a sidebar with one pane per group of Settings, General first', async () => {
    render(<SettingsWindow />)

    const sidebar = await screen.findByRole('tablist', { name: 'Settings' })
    expect(
      within(sidebar)
        .getAllByRole('tab')
        .map((tab) => tab.textContent)
    ).toEqual(['General', 'Recording', 'Transcription', 'Summary', 'Calls', 'Assistant'])
    expect(screen.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel', { name: 'General' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeInTheDocument()
  })

  test('shows the pane picked in the sidebar', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    await user.click(await screen.findByRole('tab', { name: 'Summary' }))

    expect(selectedTabs()).toEqual(['Summary'])
    expect(screen.getByRole('tabpanel', { name: 'Summary' })).toBeInTheDocument()
    expect(screen.queryByRole('tabpanel', { name: 'General' })).not.toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'OpenRouter' })).toBeInTheDocument()
  })

  test('the arrow keys move between panes, as in a sidebar', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    await user.click(await screen.findByRole('tab', { name: 'General' }))

    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getByRole('tab', { name: 'Transcription' })).toHaveFocus()
    expect(screen.getByRole('tabpanel', { name: 'Transcription' })).toBeInTheDocument()
    expect(selectedTabs()).toEqual(['Transcription'])

    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('tabpanel', { name: 'Recording' })).toBeInTheDocument()
    await user.keyboard('{End}')
    expect(screen.getByRole('tabpanel', { name: 'Assistant' })).toBeInTheDocument()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('tabpanel', { name: 'General' })).toBeInTheDocument()
    await user.keyboard('{ArrowUp}')
    expect(screen.getByRole('tabpanel', { name: 'Assistant' })).toBeInTheDocument()
    await user.keyboard('{Home}')
    expect(screen.getByRole('tabpanel', { name: 'General' })).toBeInTheDocument()
  })

  test('opens at the pane the main process asks for, and moves to the next one asked', async () => {
    api.navigate({ type: 'settings-pane', pane: 'recording' })
    render(<SettingsWindow />)

    expect(await screen.findByRole('tabpanel', { name: 'Recording' })).toBeInTheDocument()
    expect(selectedTabs()).toEqual(['Recording'])

    act(() => api.navigate({ type: 'settings-pane', pane: 'calls' }))
    expect(await screen.findByRole('tabpanel', { name: 'Calls' })).toBeInTheDocument()
    expect(selectedTabs()).toEqual(['Calls'])
  })

  test('ignores a request to show a Meeting', async () => {
    api.navigate({ type: 'meeting', meetingId: 'm1' })
    render(<SettingsWindow />)

    expect(await screen.findByRole('tabpanel', { name: 'General' })).toBeInTheDocument()
  })

  test('has no form-wide Save button: changes apply as they are made', async () => {
    for (const pane of ['General', 'Recording', 'Transcription', 'Summary', 'Calls'] as const) {
      const user = userEvent.setup()
      const { unmount } = render(<SettingsWindow />)
      await user.click(await screen.findByRole('tab', { name: pane }))
      expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
      unmount()
    }
  })

  test('says when the Settings cannot be loaded', async () => {
    api.getSettings = () => Promise.reject(new Error('engine closed'))
    await renderSettingsPane('Summary')

    expect(
      await screen.findByText('Could not load the Settings: engine closed')
    ).toBeInTheDocument()
  })
})

describe('the Summary pane', () => {
  test('shows the summary provider, model and language the engine holds', async () => {
    await renderSettingsPane('Summary')

    expect(await screen.findByRole('radio', { name: 'OpenRouter' })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Ollama/ })).not.toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Model' })).toHaveValue(
      'deepseek/deepseek-v4.1-flash'
    )
    expect(screen.getByRole('combobox', { name: 'Summary language' })).toHaveDisplayValue(
      "Meeting's main language"
    )
    // What the hint says is sent is what the engine sends (README, Privacy).
    expect(
      screen.getByText(
        'Only the transcript text with Speaker names, your User Notes and the Summary template’s instructions are sent (for a Question, only it and the few passages found for it, with their Meeting’s title and date), and only to zero-data-retention endpoints of providers that do not collect data. This cannot be turned off.'
      )
    ).toBeInTheDocument()
  })

  test('switching to Ollama applies at once and asks for its base URL and model', async () => {
    const user = await renderSettingsPane('Summary')

    await user.click(await screen.findByRole('radio', { name: /Ollama/ }))

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settingsChanges).toEqual([{ summaryProvider: 'ollama' }])
    expect(screen.getByRole('textbox', { name: 'Base URL' })).toHaveValue(
      'http://localhost:11434/v1'
    )
    expect(screen.queryByText(/zero-data-retention/)).not.toBeInTheDocument()
  })

  test('a model is applied when the field is left, and only when it changed', async () => {
    api.settings = { ...api.settings, summaryProvider: 'ollama' }
    const user = await renderSettingsPane('Summary')
    const model = await screen.findByRole('textbox', { name: 'Model' })

    await user.click(model)
    await user.tab()
    expect(api.settingsChanges).toEqual([])

    await user.clear(model)
    await user.type(model, 'llama3.3:70b')
    expect(api.settingsChanges).toEqual([])
    await user.tab()

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settings).toMatchObject({ summaryProvider: 'ollama', ollamaModel: 'llama3.3:70b' })
  })

  test('Enter applies the OpenRouter model', async () => {
    const user = await renderSettingsPane('Summary')
    const model = await screen.findByRole('textbox', { name: 'Model' })

    await user.clear(model)
    await user.type(model, 'qwen/qwen3-32b{Enter}')

    await findSaved()
    expect(api.settingsChanges).toEqual([{ openRouterModel: 'qwen/qwen3-32b' }])
  })

  test('Escape puts back the applied value', async () => {
    const user = await renderSettingsPane('Summary')
    const model = await screen.findByRole('textbox', { name: 'Model' })

    await user.type(model, '-typo{Escape}')

    expect(model).toHaveValue('deepseek/deepseek-v4.1-flash')
    await user.tab()
    expect(api.settingsChanges).toEqual([])
  })

  test('a refused value is explained next to its field and kept for fixing', async () => {
    api.settings = { ...api.settings, summaryProvider: 'ollama' }
    const user = await renderSettingsPane('Summary')
    api.updateSettingsWillThrow(
      new Error(
        "Error invoking remote method 'settings:update': Error: The Ollama base URL must point at this Mac (localhost), so transcript text stays here: llm.example.com"
      )
    )
    const baseUrl = await screen.findByRole('textbox', { name: 'Base URL' })

    await user.clear(baseUrl)
    await user.type(baseUrl, 'https://llm.example.com/v1{Enter}')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      /^The Ollama base URL must point at this Mac \(localhost\), so transcript text stays here/
    )
    expect(baseUrl).toHaveValue('https://llm.example.com/v1')
    expect(baseUrl).toHaveAttribute('aria-invalid', 'true')
    expect(baseUrl).toHaveAccessibleDescription(expect.stringContaining('must point at this Mac'))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    // Editing again clears the refusal until the next try.
    await user.type(baseUrl, 'x')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(baseUrl).not.toHaveAttribute('aria-invalid')
  })

  test('a fixed summary language applies at once, and the Meeting language is saved as none', async () => {
    const user = await renderSettingsPane('Summary')
    const language = await screen.findByRole('combobox', { name: 'Summary language' })

    await user.selectOptions(language, 'Portuguese')
    await findSaved()
    expect(api.settings.summaryLanguage).toBe('portuguese')

    await user.selectOptions(language, "Meeting's main language")
    await expect.poll(() => api.settings.summaryLanguage).toBeNull()
  })

  test('shows a language saved earlier even when it is not in the list', async () => {
    api.settings = { ...api.settings, summaryLanguage: 'japanese' }
    await renderSettingsPane('Summary')

    expect(await screen.findByRole('combobox', { name: 'Summary language' })).toHaveDisplayValue(
      'Japanese'
    )
  })
})

describe('the OpenRouter API key in Settings', () => {
  test('says when no key is set', async () => {
    await renderSettingsPane('Summary')

    expect(
      await screen.findByText('No API key: Summaries via OpenRouter will fail.')
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove key' })).not.toBeInTheDocument()
  })

  test('says when the key comes from the environment', async () => {
    api.settings = { ...api.settings, openRouterApiKey: 'environment' }
    await renderSettingsPane('Summary')

    expect(
      await screen.findByText(/Using OPENROUTER_API_KEY from the environment/)
    ).toBeInTheDocument()
  })

  test('keeps an explicit save, then is only shown as saved, never as text', async () => {
    const user = await renderSettingsPane('Summary')

    const field = await screen.findByLabelText('OpenRouter API key')
    expect(field).toHaveAttribute('type', 'password')
    await user.type(field, 'sk-or-v1-secret')
    await user.tab()
    expect(api.settings.openRouterApiKey).toBe('missing')
    await user.click(screen.getByRole('button', { name: 'Save key' }))

    expect(await screen.findByText('Saved in the macOS Keychain.')).toBeInTheDocument()
    expect(field).toHaveValue('')
    expect(document.body.innerHTML).not.toContain('sk-or-v1-secret')
    expect(api.settingsChanges).toEqual([])
  })

  test('the save button waits for a key', async () => {
    const user = await renderSettingsPane('Summary')

    const save = await screen.findByRole('button', { name: 'Save key' })
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('OpenRouter API key'), '   ')
    expect(save).toBeDisabled()
  })

  test('shows why the key could not be saved and keeps what was typed', async () => {
    api.saveApiKeyWillThrow(
      new Error(
        'The API key was not saved: this Mac cannot encrypt it (the Keychain is unavailable).'
      )
    )
    const user = await renderSettingsPane('Summary')

    const field = await screen.findByLabelText('OpenRouter API key')
    await user.type(field, 'sk-or-v1-secret')
    await user.click(screen.getByRole('button', { name: 'Save key' }))

    const keySection = screen.getByRole('group', { name: 'OpenRouter API key' })
    expect(await within(keySection).findByRole('alert')).toHaveTextContent(
      'this Mac cannot encrypt it'
    )
    expect(field).toHaveValue('sk-or-v1-secret')
    expect(within(keySection).getByText(/No API key/)).toBeInTheDocument()
  })

  test('a saved key can be removed', async () => {
    api.settings = { ...api.settings, openRouterApiKey: 'saved' }
    const user = await renderSettingsPane('Summary')

    await user.click(await screen.findByRole('button', { name: 'Remove key' }))

    expect(await screen.findByText(/No API key/)).toBeInTheDocument()
    expect(api.settings.openRouterApiKey).toBe('missing')
  })

  test('Enter saves the key and nothing else', async () => {
    const user = await renderSettingsPane('Summary')

    await user.type(await screen.findByLabelText('OpenRouter API key'), 'sk-or-v1-secret{Enter}')

    expect(await screen.findByText('Saved in the macOS Keychain.')).toBeInTheDocument()
    expect(api.settingsChanges).toEqual([])
  })

  test('Enter in an empty key field does nothing', async () => {
    const user = await renderSettingsPane('Summary')

    await user.type(await screen.findByLabelText('OpenRouter API key'), '{Enter}')

    expect(screen.getByText(/No API key/)).toBeInTheDocument()
    expect(api.settingsChanges).toEqual([])
  })

  test('is only asked for while OpenRouter is the provider', async () => {
    api.settings = { ...api.settings, summaryProvider: 'ollama' }
    const user = await renderSettingsPane('Summary')

    await screen.findByRole('textbox', { name: 'Base URL' })
    expect(screen.queryByLabelText('OpenRouter API key')).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'OpenRouter' }))
    expect(await screen.findByLabelText('OpenRouter API key')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Base URL' })).not.toBeInTheDocument()
  })
})

describe('the Vocabulary in Settings', () => {
  test('shows the terms one per line and applies the edited list when the field is left', async () => {
    api.settings = {
      ...api.settings,
      vocabulary: ['Ana Beatriz', 'Kubernetes'],
      vocabularyInPrompt: 2
    }
    const user = await renderSettingsPane('Transcription')

    const vocabulary = await screen.findByRole('textbox', { name: 'Vocabulary' })
    expect(vocabulary).toHaveValue('Ana Beatriz\nKubernetes')
    // Enter starts a new line; it does not apply.
    await user.type(vocabulary, '{Enter}Thaynara')
    expect(api.settingsChanges).toEqual([])
    await user.tab()

    await findSaved()
    expect(api.settingsChanges.at(-1)).toEqual({
      vocabulary: ['Ana Beatriz', 'Kubernetes', 'Thaynara']
    })
  })

  test('says which terms are left out of the prompt when they do not all fit', async () => {
    const terms = Array.from({ length: 30 }, (_, i) => `Termo ${i + 1}`)
    api.settings = { ...api.settings, vocabulary: terms, vocabularyInPrompt: 22 }
    await renderSettingsPane('Transcription')

    expect(
      await screen.findByText(/Only the first 22 of 30 terms fit in Whisper's prompt/)
    ).toHaveTextContent('"Termo 23" and the ones after it are not used')
  })

  test('says nothing about the limit while every term fits', async () => {
    api.settings = { ...api.settings, vocabulary: ['Kubernetes'], vocabularyInPrompt: 1 }
    await renderSettingsPane('Transcription')

    await screen.findByRole('textbox', { name: 'Vocabulary' })
    expect(screen.queryByText(/Only the first/)).not.toBeInTheDocument()
  })
})

describe('the Recording pane', () => {
  test('explains how to allow recording, with a link to each System Settings pane', async () => {
    const user = await renderSettingsPane('Recording')

    const permissions = await screen.findByRole('region', { name: 'Recording permissions' })
    expect(permissions).toHaveTextContent('Privacy & Security › Microphone')
    expect(permissions).toHaveTextContent(
      'Privacy & Security › Screen & System Audio Recording › System Audio Recording Only'
    )
    await user.click(within(permissions).getByRole('button', { name: 'Open Microphone settings' }))
    await user.click(
      within(permissions).getByRole('button', { name: 'Open System Audio Recording settings' })
    )

    expect(api.privacySettingsOpened).toEqual(['microphone', 'system'])
  })

  test('says why System Settings could not be opened', async () => {
    api.privacySettingsWillThrow(new Error('No application knows how to open the link'))
    const user = await renderSettingsPane('Recording')

    const permissions = await screen.findByRole('region', { name: 'Recording permissions' })
    await user.click(within(permissions).getByRole('button', { name: 'Open Microphone settings' }))

    expect(await within(permissions).findByRole('alert')).toHaveTextContent(
      'Could not open System Settings: No application knows how to open the link'
    )
  })
})
