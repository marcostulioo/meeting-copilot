import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test } from 'vitest'
import { HistoryWindow } from '../../src/renderer/src/HistoryWindow'
import { SettingsWindow } from '../../src/renderer/src/SettingsWindow'
import { FakeMeetingCopilotApi } from './fake-api'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

describe('the Settings window', () => {
  test('shows the summary provider, model and language the engine holds', async () => {
    render(<SettingsWindow />)

    expect(await screen.findByRole('radio', { name: 'OpenRouter' })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Ollama/ })).not.toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Model' })).toHaveValue(
      'deepseek/deepseek-v4.1-flash'
    )
    expect(screen.getByRole('combobox', { name: 'Summary language' })).toHaveDisplayValue(
      "Meeting's main language"
    )
    expect(screen.getByText(/zero-data-retention/)).toBeInTheDocument()
  })

  test('switching to Ollama asks for its base URL and model and saves them', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    await user.click(await screen.findByRole('radio', { name: /Ollama/ }))
    const baseUrl = screen.getByRole('textbox', { name: 'Base URL' })
    expect(baseUrl).toHaveValue('http://localhost:11434/v1')
    await user.clear(screen.getByRole('textbox', { name: 'Model' }))
    await user.type(screen.getByRole('textbox', { name: 'Model' }), 'llama3.3:70b')
    expect(screen.queryByText(/zero-data-retention/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Settings saved')
    expect(api.settings).toMatchObject({ summaryProvider: 'ollama', ollamaModel: 'llama3.3:70b' })
  })

  test('changing the OpenRouter model saves it', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    const model = await screen.findByRole('textbox', { name: 'Model' })
    await user.clear(model)
    await user.type(model, 'qwen/qwen3-32b')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await screen.findByRole('status')
    expect(api.settingsChanges.at(-1)).toMatchObject({
      summaryProvider: 'openrouter',
      openRouterModel: 'qwen/qwen3-32b'
    })
  })

  test('a fixed summary language is saved, and the Meeting language is saved as none', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)
    const language = await screen.findByRole('combobox', { name: 'Summary language' })

    await user.selectOptions(language, 'Portuguese')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('status')
    expect(api.settings.summaryLanguage).toBe('portuguese')

    await user.selectOptions(language, "Meeting's main language")
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('status')
    expect(api.settings.summaryLanguage).toBeNull()
  })

  test('shows a language saved earlier even when it is not in the list', async () => {
    api.settings = { ...api.settings, summaryLanguage: 'japanese' }
    render(<SettingsWindow />)

    expect(await screen.findByRole('combobox', { name: 'Summary language' })).toHaveDisplayValue(
      'Japanese'
    )
  })

  test('shows why the engine refused a change', async () => {
    const user = userEvent.setup()
    api.updateSettingsWillThrow(
      new Error(
        'The Ollama base URL must point at this Mac (localhost), so transcript text stays here: llm.example.com'
      )
    )
    render(<SettingsWindow />)

    await user.click(await screen.findByRole('radio', { name: /Ollama/ }))
    const baseUrl = screen.getByRole('textbox', { name: 'Base URL' })
    await user.clear(baseUrl)
    await user.type(baseUrl, 'https://llm.example.com/v1')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The Ollama base URL must point at this Mac'
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  test('says when the Settings cannot be loaded', async () => {
    api.getSettings = () => Promise.reject(new Error('engine closed'))
    render(<SettingsWindow />)

    expect(
      await screen.findByText('Could not load the Settings: engine closed')
    ).toBeInTheDocument()
  })
})

describe('the OpenRouter API key in Settings', () => {
  test('says when no key is set', async () => {
    render(<SettingsWindow />)

    expect(
      await screen.findByText('No API key: Summaries via OpenRouter will fail.')
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove key' })).not.toBeInTheDocument()
  })

  test('says when the key comes from the environment', async () => {
    api.settings = { ...api.settings, openRouterApiKey: 'environment' }
    render(<SettingsWindow />)

    expect(
      await screen.findByText(/Using OPENROUTER_API_KEY from the environment/)
    ).toBeInTheDocument()
  })

  test('is saved, then only shown as saved, never as text', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    const field = await screen.findByLabelText('OpenRouter API key')
    expect(field).toHaveAttribute('type', 'password')
    await user.type(field, 'sk-or-v1-secret')
    await user.click(screen.getByRole('button', { name: 'Save key' }))

    expect(await screen.findByText('Saved in the macOS Keychain.')).toBeInTheDocument()
    expect(field).toHaveValue('')
    expect(document.body.innerHTML).not.toContain('sk-or-v1-secret')
  })

  test('the save button waits for a key', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    const save = await screen.findByRole('button', { name: 'Save key' })
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('OpenRouter API key'), '   ')
    expect(save).toBeDisabled()
  })

  test('shows why the key could not be saved and keeps what was typed', async () => {
    const user = userEvent.setup()
    api.saveApiKeyWillThrow(
      new Error(
        'The API key was not saved: this Mac cannot encrypt it (the Keychain is unavailable).'
      )
    )
    render(<SettingsWindow />)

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
    const user = userEvent.setup()
    api.settings = { ...api.settings, openRouterApiKey: 'saved' }
    render(<SettingsWindow />)

    await user.click(await screen.findByRole('button', { name: 'Remove key' }))

    expect(await screen.findByText(/No API key/)).toBeInTheDocument()
    expect(api.settings.openRouterApiKey).toBe('missing')
  })

  test('Enter saves the key without saving the rest of the form', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    await user.type(await screen.findByLabelText('OpenRouter API key'), 'sk-or-v1-secret{Enter}')

    expect(await screen.findByText('Saved in the macOS Keychain.')).toBeInTheDocument()
    expect(api.settingsChanges).toEqual([])
    expect(screen.queryByText('Settings saved')).not.toBeInTheDocument()
  })

  test('Enter in an empty key field does nothing', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

    await user.type(await screen.findByLabelText('OpenRouter API key'), '{Enter}')

    expect(screen.getByText(/No API key/)).toBeInTheDocument()
    expect(api.settingsChanges).toEqual([])
  })

  test('is only asked for while OpenRouter is the provider', async () => {
    api.settings = { ...api.settings, summaryProvider: 'ollama' }
    render(<SettingsWindow />)

    await screen.findByRole('textbox', { name: 'Base URL' })
    expect(screen.queryByLabelText('OpenRouter API key')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'OpenRouter' }))
    expect(screen.getByLabelText('OpenRouter API key')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Base URL' })).not.toBeInTheDocument()
  })
})

describe('the Vocabulary in Settings', () => {
  test('shows the terms one per line and saves the edited list', async () => {
    api.settings = {
      ...api.settings,
      vocabulary: ['Ana Beatriz', 'Kubernetes'],
      vocabularyInPrompt: 2
    }
    const user = userEvent.setup()
    render(<SettingsWindow />)

    const vocabulary = await screen.findByRole('textbox', { name: 'Vocabulary' })
    expect(vocabulary).toHaveValue('Ana Beatriz\nKubernetes')
    await user.type(vocabulary, '{Enter}Thaynara')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await screen.findByRole('status')
    expect(api.settingsChanges.at(-1)?.vocabulary).toEqual([
      'Ana Beatriz',
      'Kubernetes',
      'Thaynara'
    ])
    expect(api.settingsChanges.at(-1)).not.toHaveProperty('vocabularyInPrompt')
  })

  test('says which terms are left out of the prompt when they do not all fit', async () => {
    const terms = Array.from({ length: 30 }, (_, i) => `Termo ${i + 1}`)
    api.settings = { ...api.settings, vocabulary: terms, vocabularyInPrompt: 22 }
    render(<SettingsWindow />)

    expect(
      await screen.findByText(/Only the first 22 of 30 terms fit in Whisper's prompt/)
    ).toHaveTextContent('"Termo 23" and the ones after it are not used')
  })

  test('says nothing about the limit while every term fits', async () => {
    api.settings = { ...api.settings, vocabulary: ['Kubernetes'], vocabularyInPrompt: 1 }
    render(<SettingsWindow />)

    await screen.findByRole('textbox', { name: 'Vocabulary' })
    expect(screen.queryByText(/Only the first/)).not.toBeInTheDocument()
  })
})

describe('opening Settings from the history window', () => {
  test('the Settings button opens the Settings window', async () => {
    const user = userEvent.setup()
    render(<HistoryWindow />)

    await user.click(screen.getByRole('button', { name: 'Settings…' }))

    expect(api.openSettingsCount).toBe(1)
  })

  test('explains how to allow recording, with a link to each System Settings pane', async () => {
    const user = userEvent.setup()
    render(<SettingsWindow />)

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
    const user = userEvent.setup()
    api.privacySettingsWillThrow(new Error('No application knows how to open the link'))
    render(<SettingsWindow />)

    const permissions = await screen.findByRole('region', { name: 'Recording permissions' })
    await user.click(within(permissions).getByRole('button', { name: 'Open Microphone settings' }))

    expect(await within(permissions).findByRole('alert')).toHaveTextContent(
      'Could not open System Settings: No application knows how to open the link'
    )
  })
})
