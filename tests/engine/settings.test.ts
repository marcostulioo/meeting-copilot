import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { DEFAULT_SUMMARY_MODEL } from '../../src/engine'
import { startTestEngine, type TestEngine } from '../support/engine'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

describe('Settings', () => {
  test('start with OpenRouter, the default model and the Meeting language', async () => {
    t = await startTestEngine({ summary: { environmentApiKey: undefined } })

    expect(t.engine.getSettings()).toEqual({
      summaryProvider: 'openrouter',
      openRouterModel: DEFAULT_SUMMARY_MODEL,
      ollamaBaseUrl: 'http://localhost:11434/v1',
      ollamaModel: 'qwen3:8b',
      summaryLanguage: null,
      openRouterApiKey: 'missing'
    })
  })
})

describe('changing Settings', () => {
  test('returns the new Settings and keeps them across a restart', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir })
      const changed = before.engine.updateSettings({
        summaryProvider: 'ollama',
        ollamaModel: '  llama3.3:70b  ',
        summaryLanguage: 'Portuguese'
      })
      expect(changed).toMatchObject({
        summaryProvider: 'ollama',
        ollamaModel: 'llama3.3:70b',
        summaryLanguage: 'portuguese',
        openRouterModel: DEFAULT_SUMMARY_MODEL
      })
      await before.dispose()

      t = await startTestEngine({ dataDir })
      expect(t.engine.getSettings()).toEqual(changed)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  test('back to the Meeting language with a null summary language', async () => {
    t = await startTestEngine()
    t.engine.updateSettings({ summaryLanguage: 'english' })

    expect(t.engine.updateSettings({ summaryLanguage: null }).summaryLanguage).toBeNull()
  })

  test.each([
    [{ summaryProvider: 'anthropic' }, 'The summary provider must be "openrouter" or "ollama"'],
    [{ openRouterModel: '   ' }, 'The OpenRouter model cannot be blank'],
    [{ ollamaModel: '' }, 'The Ollama model cannot be blank'],
    [{ ollamaBaseUrl: 'not a url' }, 'The Ollama base URL is not a valid http(s) URL: not a url'],
    [
      { ollamaBaseUrl: 'ftp://localhost/v1' },
      'The Ollama base URL is not a valid http(s) URL: ftp://localhost/v1'
    ],
    [
      { ollamaBaseUrl: 'https://llm.example.com/v1' },
      'The Ollama base URL must point at this Mac (localhost), so transcript text stays here: llm.example.com'
    ],
    [
      { ollamaBaseUrl: 'http://127.example.com/v1' },
      'The Ollama base URL must point at this Mac (localhost), so transcript text stays here: 127.example.com'
    ],
    [
      { summaryLanguage: '  ' },
      'The summary language cannot be blank; use null for the Meeting language'
    ],
    [{ summaryLanguage: 42 }, 'The summary language must be text or null'],
    [{ openRouterModel: 7 }, 'The OpenRouter model cannot be blank'],
    [{ theme: 'dark' }, 'Unknown Setting: theme']
  ])('refuses %j and changes nothing', async (changes, reason) => {
    t = await startTestEngine()
    const before = t.engine.getSettings()

    expect(() =>
      t!.engine.updateSettings({ ollamaModel: 'changed:1b', ...(changes as object) })
    ).toThrow(reason)
    expect(t.engine.getSettings()).toEqual(before)
  })

  test('accepts any address on this Mac for Ollama', async () => {
    t = await startTestEngine()

    for (const url of [
      'http://127.0.0.1:11434/v1',
      'http://[::1]:11434/v1',
      'http://localhost:8080'
    ]) {
      expect(t.engine.updateSettings({ ollamaBaseUrl: url }).ollamaBaseUrl).toBe(url)
    }
  })
})
