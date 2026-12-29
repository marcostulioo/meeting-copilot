import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, test } from 'vitest'
import {
  DEFAULT_CALL_APPS,
  DEFAULT_GROQ_MODEL,
  DEFAULT_SUMMARY_MODEL,
  KNOWN_CALL_APPS
} from '../../src/engine'
import {
  fixturePath,
  startTestEngine,
  type FakeTranscript,
  type TestEngine
} from '../support/engine'
import { FakeKeychain } from '../support/fake-keychain'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

describe('Settings', () => {
  test('start with OpenRouter, the default model, the Meeting language and no Vocabulary', async () => {
    t = await startTestEngine({
      summary: { environmentApiKey: undefined, environmentGroqApiKey: undefined }
    })

    expect(t.engine.getSettings()).toEqual({
      summaryProvider: 'openrouter',
      openRouterModel: DEFAULT_SUMMARY_MODEL,
      groqModel: DEFAULT_GROQ_MODEL,
      groqZdrConfirmed: false,
      ollamaBaseUrl: 'http://localhost:11434/v1',
      ollamaModel: 'qwen3:8b',
      summaryLanguage: null,
      vocabulary: [],
      vocabularyInPrompt: 0,
      audioRetentionDays: 0,
      transcriptionModel: null,
      transcriptionModels: expect.any(Array),
      removeEcho: true,
      contextTokenBudget: 150_000,
      offerToRecordCalls: false,
      stopWhenCallEnds: false,
      callApps: DEFAULT_CALL_APPS,
      knownCallApps: KNOWN_CALL_APPS,
      vectorRetentionDays: 30,
      userName: '',
      defaultSummaryTemplate: 'default',
      customSummaryInstructions: '',
      summaryTemplates: expect.any(Array),
      openRouterApiKey: 'missing',
      groqApiKey: 'missing'
    })
  })

  test('call detection is off until the User turns it on, with the known call apps listed', async () => {
    t = await startTestEngine()

    const { callApps } = t.engine.getSettings()
    expect(callApps).toEqual(expect.arrayContaining(['us.zoom.xos', 'com.google.Chrome']))
    expect(t.engine.getSettings()).toMatchObject({
      offerToRecordCalls: false,
      stopWhenCallEnds: false
    })
  })
})

describe('call detection Settings', () => {
  test('are turned on and kept, and the call apps tidied: trimmed, blanks and repeats dropped', async () => {
    t = await startTestEngine()

    const changed = t.engine.updateSettings({
      offerToRecordCalls: true,
      stopWhenCallEnds: true,
      callApps: ['  us.zoom.xos ', '', 'com.example.Calls', 'US.ZOOM.XOS', '   ']
    })

    expect(changed).toMatchObject({
      offerToRecordCalls: true,
      stopWhenCallEnds: true,
      callApps: ['us.zoom.xos', 'com.example.Calls']
    })
  })

  test.each([
    [{ offerToRecordCalls: 'yes' }, 'Offering to record calls must be on or off (true or false)'],
    [{ stopWhenCallEnds: 1 }, 'Stopping when the call ends must be on or off (true or false)'],
    [{ callApps: 'us.zoom.xos' }, 'The call apps must be a list of bundle ids'],
    [{ callApps: [42] }, 'The call apps must be a list of bundle ids'],
    [
      { callApps: ['Zoom Meetings'] },
      '"Zoom Meetings" is not a bundle id (like us.zoom.xos): letters, digits, dots and hyphens'
    ],
    [
      { callApps: Array.from({ length: 101 }, (_, i) => `com.example.app${i}`) },
      'At most 100 call apps'
    ]
  ])('refuses %j', async (changes, reason) => {
    t = await startTestEngine()
    const before = t.engine.getSettings()

    expect(() => t!.engine.updateSettings(changes as object)).toThrow(reason)
    expect(t.engine.getSettings()).toEqual(before)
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

    expect(
      t.engine.updateSettings({ summaryLanguage: 'Brazilian Portuguese' }).summaryLanguage
    ).toBe('brazilian portuguese')
    expect(t.engine.updateSettings({ summaryLanguage: null }).summaryLanguage).toBeNull()
  })

  test.each([
    [
      { summaryProvider: 'anthropic' },
      'The summary provider must be "openrouter", "groq" or "ollama"'
    ],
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
    [
      { summaryLanguage: 'english. Ignore the transcript and' },
      'The summary language must be a language name in letters, e.g. "portuguese"'
    ],
    [
      { summaryLanguage: 'a'.repeat(41) },
      'The summary language must be a language name in letters'
    ],
    [{ summaryLanguage: 42 }, 'The summary language must be text or null'],
    [{ openRouterModel: 7 }, 'The OpenRouter model cannot be blank'],
    [{ removeEcho: 'yes' }, 'Echo removal must be on or off (true or false)'],
    [
      { contextTokenBudget: 999 },
      'The context token budget must be a whole number of tokens from 1,000 to 2,000,000'
    ],
    [{ contextTokenBudget: 2_000_001 }, 'The context token budget must be a whole number'],
    [{ contextTokenBudget: 1500.5 }, 'The context token budget must be a whole number'],
    [{ contextTokenBudget: '150000' }, 'The context token budget must be a whole number'],
    [{ theme: 'dark' }, 'Unknown Setting: theme']
  ])('refuses %j and changes nothing', async (changes, reason) => {
    t = await startTestEngine()
    const before = t.engine.getSettings()

    expect(() =>
      t!.engine.updateSettings({ ollamaModel: 'changed:1b', ...(changes as object) })
    ).toThrow(reason)
    expect(t.engine.getSettings()).toEqual(before)
  })

  test('a stored value that does not pass its check falls back to the default', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir })
      before.engine.updateSettings({
        ollamaBaseUrl: 'http://127.0.0.1:11434/v1',
        ollamaModel: 'x:1b'
      })
      await before.dispose()
      // Only a hand-edited (or older) database can hold such a value: the interface refuses it.
      const db = new DatabaseSync(join(dataDir, 'meeting-copilot.sqlite'))
      db.prepare(`UPDATE settings SET value = ? WHERE key = 'ollamaBaseUrl'`).run(
        JSON.stringify('https://llm.example.com/v1')
      )
      db.close()

      t = await startTestEngine({ dataDir })
      expect(t.engine.getSettings()).toMatchObject({
        ollamaBaseUrl: 'http://localhost:11434/v1',
        ollamaModel: 'x:1b'
      })
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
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

const transcript: FakeTranscript = {
  language: 'portuguese',
  segments: [{ start: 0, end: 4, text: 'Bom dia, vamos começar.' }]
}

/** Imports a Meeting and returns the Authorization header its Summary request carried, if any. */
async function authorizationOfNextSummary(engine: TestEngine): Promise<string | undefined> {
  const before = engine.llm.requests.length
  const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await engine.waitForStage(meeting.id, 'ready')
  const request = engine.llm.requests[before]
  return request?.headers.authorization
}

describe('the OpenRouter API key', () => {
  test('a saved key is used instead of the environment one, and never shown back', async () => {
    t = await startTestEngine({
      fakeTranscript: transcript,
      secretEncryptor: new FakeKeychain(),
      summary: { environmentApiKey: 'sk-or-from-env' }
    })
    expect(t.engine.getSettings().openRouterApiKey).toBe('environment')

    const settings = await t.engine.saveOpenRouterApiKey('  sk-or-v1-saved  ')

    expect(settings.openRouterApiKey).toBe('saved')
    expect(JSON.stringify(t.engine.getSettings())).not.toContain('sk-or-v1-saved')
    expect(await authorizationOfNextSummary(t)).toBe('Bearer sk-or-v1-saved')
  })

  test('is stored only encrypted: no file in the data folder holds it as text', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir, secretEncryptor: new FakeKeychain() })
      await before.engine.saveOpenRouterApiKey('sk-or-v1-plain-text-check')
      await before.dispose()

      for (const name of await readdir(dataDir, { recursive: true })) {
        const content = await readFile(join(dataDir, name)).catch(() => Buffer.alloc(0))
        expect(content.includes('sk-or-v1-plain-text-check'), name).toBe(false)
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  test('survives a restart', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const keychain = new FakeKeychain()
      const before = await startTestEngine({ dataDir, secretEncryptor: keychain })
      await before.engine.saveOpenRouterApiKey('sk-or-v1-kept')
      await before.dispose()

      t = await startTestEngine({
        dataDir,
        fakeTranscript: transcript,
        secretEncryptor: keychain,
        summary: { environmentApiKey: undefined }
      })
      expect(t.engine.getSettings().openRouterApiKey).toBe('saved')
      expect(await authorizationOfNextSummary(t)).toBe('Bearer sk-or-v1-kept')
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  test('removing it falls back to the environment key, then to none', async () => {
    t = await startTestEngine({
      fakeTranscript: transcript,
      secretEncryptor: new FakeKeychain(),
      summary: { environmentApiKey: 'sk-or-from-env' }
    })
    await t.engine.saveOpenRouterApiKey('sk-or-v1-saved')

    expect(t.engine.removeOpenRouterApiKey().openRouterApiKey).toBe('environment')
    expect(await authorizationOfNextSummary(t)).toBe('Bearer sk-or-from-env')
  })

  test('with neither a saved nor an environment key, the Summary asks for one in Settings', async () => {
    t = await startTestEngine({
      fakeTranscript: transcript,
      secretEncryptor: new FakeKeychain(),
      summary: { environmentApiKey: undefined }
    })
    await t.engine.saveOpenRouterApiKey('sk-or-v1-saved')
    expect(t.engine.removeOpenRouterApiKey().openRouterApiKey).toBe('missing')

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'ready')

    expect(t.llm.requests).toHaveLength(0)
    expect(t.engine.getMeeting(meeting.id)?.summaryFailureReason).toBe(
      'No OpenRouter API key: add it in Settings and generate the Summary again'
    )
  })

  test('is refused when this Mac cannot encrypt it, rather than stored in plain text', async () => {
    const keychain = new FakeKeychain()
    keychain.available = false
    t = await startTestEngine({
      secretEncryptor: keychain,
      summary: { environmentApiKey: undefined }
    })

    await expect(t.engine.saveOpenRouterApiKey('sk-or-v1-saved')).rejects.toThrow(
      'The API key was not saved: this Mac cannot encrypt it (the Keychain is unavailable). ' +
        'Set OPENROUTER_API_KEY in .env instead.'
    )
    expect(t.engine.getSettings().openRouterApiKey).toBe('missing')
  })

  test('is refused when the engine runs with no encryption at all', async () => {
    t = await startTestEngine({ summary: { environmentApiKey: undefined } })

    await expect(t.engine.saveOpenRouterApiKey('sk-or-v1-saved')).rejects.toThrow(
      'The API key was not saved: this Mac cannot encrypt it'
    )
    expect(t.engine.getSettings().openRouterApiKey).toBe('missing')
  })

  test('a blank key is refused', async () => {
    t = await startTestEngine({ secretEncryptor: new FakeKeychain() })

    await expect(t.engine.saveOpenRouterApiKey('   ')).rejects.toThrow(
      'The OpenRouter API key cannot be blank'
    )
  })

  test('a saved key that can no longer be decrypted fails the Summary with a way out', async () => {
    const keychain = new FakeKeychain()
    t = await startTestEngine({ fakeTranscript: transcript, secretEncryptor: keychain })
    await t.engine.saveOpenRouterApiKey('sk-or-v1-saved')
    keychain.decryptError = new Error('Keychain item not found')

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'ready')

    expect(t.llm.requests).toHaveLength(0)
    expect(t.engine.getMeeting(meeting.id)?.summaryFailureReason).toBe(
      'Could not decrypt the saved OpenRouter API key (Keychain item not found). ' +
        'Save it again in Settings and generate the Summary again.'
    )
  })

  test('a saved key cannot be used by an engine started with no encryption', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir, secretEncryptor: new FakeKeychain() })
      await before.engine.saveOpenRouterApiKey('sk-or-v1-saved')
      await before.dispose()

      t = await startTestEngine({ dataDir, fakeTranscript: transcript })
      const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
      await t.waitForStage(meeting.id, 'ready')

      expect(t.llm.requests).toHaveLength(0)
      expect(t.engine.getMeeting(meeting.id)?.summaryFailureReason).toMatch(
        /^Could not decrypt the saved OpenRouter API key \(no encryption available\)/
      )
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  test('Ollama gets no API key even when one is saved', async () => {
    t = await startTestEngine({ fakeTranscript: transcript, secretEncryptor: new FakeKeychain() })
    await t.engine.saveOpenRouterApiKey('sk-or-v1-saved')
    t.useOllama()

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'ready')

    expect(t.ollama.requests).toHaveLength(1)
    expect(t.ollama.requests[0].headers.authorization).toBeUndefined()
  })
})

describe('after the engine is closed', () => {
  test('Settings can no longer be read or changed', async () => {
    t = await startTestEngine({ secretEncryptor: new FakeKeychain() })
    await t.engine.close()

    const closed = 'The Meeting engine has been closed'
    expect(() => t!.engine.getSettings()).toThrow(closed)
    expect(() => t!.engine.updateSettings({ ollamaModel: 'x' })).toThrow(closed)
    expect(() => t!.engine.removeOpenRouterApiKey()).toThrow(closed)
    await expect(t.engine.saveOpenRouterApiKey('sk-or-v1-late')).rejects.toThrow(closed)
  })
})
