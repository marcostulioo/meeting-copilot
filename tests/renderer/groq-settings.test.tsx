import { screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { FakeMeetingCopilotApi } from './fake-api'
import { findSaved, renderSettingsPane } from './settings-helpers'

let api: FakeMeetingCopilotApi
beforeEach(() => {
  api = new FakeMeetingCopilotApi()
  window.meetingCopilot = api
})

const ZDR_LABEL = 'I turned on Zero Data Retention in the Groq console'

describe('Groq in Settings › Summary', () => {
  test('is a third provider; picking it applies at once and asks for its model, key and the ZDR confirmation', async () => {
    const user = await renderSettingsPane('Summary')
    const providers = await screen.findByRole('radiogroup', { name: 'Summary provider' })
    expect(
      within(providers)
        .getAllByRole('radio')
        .map((radio) => radio.parentElement?.textContent)
    ).toEqual(['OpenRouter', 'Groq', 'Ollama (offline, on this Mac)'])

    await user.click(screen.getByRole('radio', { name: 'Groq' }))

    expect(await findSaved()).toHaveTextContent('Saved')
    expect(api.settingsChanges).toEqual([{ summaryProvider: 'groq' }])
    expect(screen.getByRole('textbox', { name: 'Model' })).toHaveValue('openai/gpt-oss-120b')
    expect(screen.getByLabelText('Groq API key')).toHaveAttribute('type', 'password')
    expect(screen.queryByLabelText('OpenRouter API key')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: ZDR_LABEL })).not.toBeChecked()
  })

  test('until Zero Data Retention is confirmed, says nothing is sent to Groq and links to the console', async () => {
    api.settings = { ...api.settings, summaryProvider: 'groq' }
    await renderSettingsPane('Summary')

    expect(
      await screen.findByText(
        /Nothing is sent to Groq until you confirm you turned on Zero Data Retention/
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Data Controls' })).toHaveAttribute(
      'href',
      'https://console.groq.com/settings/data-controls'
    )
  })

  test('ticking the confirmation applies it, and the warning gives way to what is sent', async () => {
    api.settings = { ...api.settings, summaryProvider: 'groq' }
    const user = await renderSettingsPane('Summary')

    await user.click(await screen.findByRole('checkbox', { name: ZDR_LABEL }))

    await findSaved()
    expect(api.settingsChanges).toEqual([{ groqZdrConfirmed: true }])
    expect(screen.getByRole('checkbox', { name: ZDR_LABEL })).toBeChecked()
    expect(screen.queryByText(/Nothing is sent to Groq until/)).not.toBeInTheDocument()
    expect(
      screen.getByText(
        'Only the transcript text with Speaker names, your User Notes and the Summary template’s instructions are sent (for a Question, only it and the few passages found for it, with their Meeting’s title and date), straight to Groq, which does not train on it and, with Zero Data Retention on, keeps none of it.'
      )
    ).toBeInTheDocument()
  })

  test('applies the Groq model when the field is left', async () => {
    api.settings = { ...api.settings, summaryProvider: 'groq' }
    const user = await renderSettingsPane('Summary')
    const model = await screen.findByRole('textbox', { name: 'Model' })

    await user.clear(model)
    await user.type(model, 'openai/gpt-oss-20b')
    await user.tab()

    await findSaved()
    expect(api.settingsChanges).toEqual([{ groqModel: 'openai/gpt-oss-20b' }])
  })

  test('the Groq key is saved explicitly, then only shown as saved, and can be removed', async () => {
    api.settings = { ...api.settings, summaryProvider: 'groq' }
    const user = await renderSettingsPane('Summary')
    const keySection = await screen.findByRole('group', { name: 'Groq API key' })
    expect(within(keySection).getByText('No API key: Summaries via Groq will fail.')).toBeVisible()

    await user.type(within(keySection).getByLabelText('Groq API key'), 'gsk_secret{Enter}')

    expect(await within(keySection).findByText('Saved in the macOS Keychain.')).toBeVisible()
    expect(api.settings.groqApiKey).toBe('saved')
    expect(api.settings.openRouterApiKey).toBe('missing')
    expect(document.body.innerHTML).not.toContain('gsk_secret')

    await user.click(within(keySection).getByRole('button', { name: 'Remove key' }))
    expect(await within(keySection).findByText(/No API key/)).toBeVisible()
    expect(api.settings.groqApiKey).toBe('missing')
  })

  test('names GROQ_API_KEY when the key comes from the environment', async () => {
    api.settings = { ...api.settings, summaryProvider: 'groq', groqApiKey: 'environment' }
    await renderSettingsPane('Summary')

    expect(await screen.findByText(/Using GROQ_API_KEY from the environment/)).toBeVisible()
  })
})
