import { describe, expect, test } from 'vitest'
import { DEFAULT_SUMMARY_MODEL, summaryConfigFromEnv } from '../../src/engine'

describe('summary provider configuration from the environment', () => {
  test('defaults to OpenRouter with the default open-weight model and the API key', () => {
    expect(summaryConfigFromEnv({ OPENROUTER_API_KEY: 'sk-or-1' })).toEqual({
      provider: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: DEFAULT_SUMMARY_MODEL,
      apiKey: 'sk-or-1'
    })
    expect(DEFAULT_SUMMARY_MODEL).toMatch(/^[\w-]+\/[\w.:-]+$/)
  })

  test('has no API key when none is set', () => {
    expect(summaryConfigFromEnv({ OPENROUTER_API_KEY: '' }).apiKey).toBeUndefined()
  })

  test('uses Ollama when the base URL points anywhere but OpenRouter', () => {
    expect(
      summaryConfigFromEnv({
        MEETING_COPILOT_SUMMARY_BASE_URL: 'http://localhost:11434/v1',
        MEETING_COPILOT_SUMMARY_MODEL: 'qwen3:8b',
        OPENROUTER_API_KEY: 'sk-or-1'
      })
    ).toEqual({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b' })
  })

  test('keeps OpenRouter for any openrouter.ai base URL, with a model override', () => {
    expect(
      summaryConfigFromEnv({
        MEETING_COPILOT_SUMMARY_BASE_URL: 'https://openrouter.ai/api/v1/',
        MEETING_COPILOT_SUMMARY_MODEL: 'qwen/qwen3-32b'
      })
    ).toMatchObject({ provider: 'openrouter', model: 'qwen/qwen3-32b' })
  })
})
