import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { DEFAULT_GROQ_MODEL, type MeetingDetail } from '../../src/engine'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'
import {
  fixturePath,
  startTestEngine,
  type FakeTranscript,
  type TestEngine
} from '../support/engine'
import { FakeKeychain } from '../support/fake-keychain'

// The fake whisper-server "transcribes" any audio to this, so these tests need no Whisper model.
const transcript: FakeTranscript = {
  language: 'portuguese',
  segments: [
    { start: 0, end: 4, text: 'Decidimos lançar na sexta.' },
    { start: 4, end: 8, text: 'A Ana escreve as notas.' }
  ]
}

const ZDR_REFUSAL =
  'Groq is not used until you confirm Zero Data Retention: turn it on in the Groq console ' +
  '(Settings › Data Controls), then tick the box in Settings › Summary'

let t: TestEngine | undefined
afterEach(async () => {
  // Nothing sent to Groq ever carries OpenRouter's routing or OpenRouter's key, and every
  // request asks for the strict JSON Schema.
  for (const request of t?.groq.requests ?? []) {
    expect(request.body.provider).toBeUndefined()
    expect(request.body.response_format?.type).toBe('json_schema')
    expect(request.body.response_format?.json_schema?.strict).toBe(true)
    expect(request.headers.authorization).not.toBe('Bearer test-key')
  }
  await t?.dispose()
  t = undefined
})

async function importUntilReady(engine: TestEngine): Promise<MeetingDetail> {
  const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await engine.waitForStage(meeting.id, 'ready')
  return engine.engine.getMeeting(meeting.id)!
}

describe('Groq in Settings', () => {
  test('is a third summary provider, with its default model and Zero Data Retention unconfirmed', async () => {
    t = await startTestEngine({ summary: { environmentGroqApiKey: undefined } })

    expect(t.engine.getSettings()).toMatchObject({
      groqModel: DEFAULT_GROQ_MODEL,
      groqZdrConfirmed: false,
      groqApiKey: 'missing'
    })
    expect(DEFAULT_GROQ_MODEL).toBe('openai/gpt-oss-120b')
    expect(t.engine.updateSettings({ summaryProvider: 'groq' }).summaryProvider).toBe('groq')
    expect(t.engine.updateSettings({ groqModel: '  openai/gpt-oss-20b ' }).groqModel).toBe(
      'openai/gpt-oss-20b'
    )
    expect(t.engine.updateSettings({ groqZdrConfirmed: true }).groqZdrConfirmed).toBe(true)
  })

  test.each([
    [{ groqModel: '  ' }, 'The Groq model cannot be blank'],
    [
      { groqZdrConfirmed: 'yes' },
      'Confirming Zero Data Retention in the Groq console must be on or off (true or false)'
    ],
    [
      { summaryProvider: 'anthropic' },
      'The summary provider must be "openrouter", "groq" or "ollama"'
    ]
  ])('refuses %j', async (change, reason) => {
    t = await startTestEngine()

    expect(() => t!.engine.updateSettings(change as never)).toThrow(reason)
  })
})

describe('summarizing with Groq', () => {
  test('sends nothing to Groq until the User confirms Zero Data Retention, and says why', async () => {
    t = await startTestEngine({ fakeTranscript: transcript })
    t.useGroq({ zdrConfirmed: false })

    const meeting = await importUntilReady(t)

    expect(t.groq.requests).toHaveLength(0)
    expect(t.llm.requests).toHaveLength(0)
    expect(meeting.summary).toBeNull()
    expect(meeting.summaryFailureReason).toBe(ZDR_REFUSAL)
  })

  test('once confirmed, asks Groq for a strict JSON Schema Summary with the Groq key and no OpenRouter routing', async () => {
    t = await startTestEngine({
      fakeTranscript: transcript,
      summary: { environmentGroqApiKey: 'gsk_from_env' }
    })
    t.useGroq()
    t.groq.answerWith(() => ({
      body: chatCompletion(emptySummary(), { model: 'openai/gpt-oss-120b' })
    }))

    const meeting = await importUntilReady(t)

    expect(t.llm.requests).toHaveLength(0)
    expect(t.groq.requests).toHaveLength(1)
    const [request] = t.groq.requests
    expect(request.path).toBe('/api/v1/chat/completions')
    expect(request.headers.authorization).toBe('Bearer gsk_from_env')
    expect(request.body.model).toBe(DEFAULT_GROQ_MODEL)
    expect(request.body.provider).toBeUndefined()
    expect(request.body.response_format?.json_schema?.strict).toBe(true)
    // Only the text: every Segment with its ID, nothing else from the Mac.
    const prompt = request.body.messages.map((m) => m.content).join('\n')
    for (const segment of meeting.finalTranscript) expect(prompt).toContain(segment.text)
    expect(meeting.summaryFailureReason).toBeNull()
    expect(meeting.summary).toMatchObject({ provider: 'groq', model: 'openai/gpt-oss-120b' })
  })

  test('uses the model in Settings', async () => {
    t = await startTestEngine({ fakeTranscript: transcript })
    t.useGroq({ model: 'openai/gpt-oss-20b' })

    await importUntilReady(t)

    expect(t.groq.requests.map((r) => r.body.model)).toEqual(['openai/gpt-oss-20b'])
  })

  test('unticking the confirmation stops the next Summary from going to Groq', async () => {
    t = await startTestEngine({ fakeTranscript: transcript })
    t.useGroq()
    const meeting = await importUntilReady(t)
    expect(t.groq.requests).toHaveLength(1)

    t.engine.updateSettings({ groqZdrConfirmed: false })
    await t.engine.regenerateSummary(meeting.id)
    await expect
      .poll(() => t!.engine.getMeeting(meeting.id)?.summaryFailureReason)
      .toBe(ZDR_REFUSAL)

    expect(t.groq.requests).toHaveLength(1)
  })

  test('is not called without a Groq API key, even when an OpenRouter key is there', async () => {
    t = await startTestEngine({
      fakeTranscript: transcript,
      summary: { environmentApiKey: 'sk-or-123', environmentGroqApiKey: undefined }
    })
    t.useGroq()

    const meeting = await importUntilReady(t)

    expect(t.groq.requests).toHaveLength(0)
    expect(meeting.summaryFailureReason).toBe(
      'No Groq API key: add it in Settings and generate the Summary again'
    )
  })

  test('transcript text never goes to a remote server posing as Groq', async () => {
    t = await startTestEngine({
      fakeTranscript: transcript,
      summary: { groqBaseUrl: 'https://groq.example.com/openai/v1' }
    })
    t.useGroq()

    const meeting = await importUntilReady(t)

    expect(meeting.summaryFailureReason).toBe(
      'Meeting text goes only to OpenRouter, Groq or a server on this Mac; groq.example.com is none of them'
    )
  })

  test.each([
    [
      401,
      'Invalid API Key',
      'The provider answered HTTP 401: Invalid API Key. The API key was refused: check it in Settings › Summary.'
    ],
    [
      429,
      'Rate limit reached for model openai/gpt-oss-120b',
      'The provider answered HTTP 429: Rate limit reached for model openai/gpt-oss-120b. Too many requests for now: wait a minute and try again.'
    ],
    [
      404,
      'The model `openai/gpt-oss-1200b` does not exist',
      'The provider answered HTTP 404: The model `openai/gpt-oss-1200b` does not exist. Check the model name in Settings › Summary.'
    ]
  ])('says in plain words what an HTTP %i means', async (status, message, reason) => {
    t = await startTestEngine({ fakeTranscript: transcript })
    t.useGroq()
    t.groq.answerWith(() => ({
      status,
      body: { error: { message, type: 'invalid_request_error' } }
    }))

    const meeting = await importUntilReady(t)

    expect(meeting.summaryFailureReason).toBe(reason)
  })
})

describe('the Groq API key', () => {
  test('a saved key is used instead of the environment one, never shown back and never sent to OpenRouter', async () => {
    t = await startTestEngine({
      fakeTranscript: transcript,
      secretEncryptor: new FakeKeychain(),
      summary: { environmentGroqApiKey: 'gsk_from_env' }
    })
    expect(t.engine.getSettings().groqApiKey).toBe('environment')

    const settings = await t.engine.saveGroqApiKey('  gsk_saved  ')

    expect(settings.groqApiKey).toBe('saved')
    expect(settings.openRouterApiKey).toBe('environment')
    expect(JSON.stringify(t.engine.getSettings())).not.toContain('gsk_saved')
    const meeting = await importUntilReady(t)
    expect(t.llm.requests.map((r) => r.headers.authorization)).toEqual(['Bearer test-key'])

    t.useGroq()
    await t.engine.regenerateSummary(meeting.id)
    await expect.poll(() => t!.groq.requests.length).toBe(1)
    expect(t.groq.requests[0].headers.authorization).toBe('Bearer gsk_saved')
  })

  test('is stored only encrypted: no file in the data folder holds it as text', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir, secretEncryptor: new FakeKeychain() })
      await before.engine.saveGroqApiKey('gsk_plain_text_check')
      await before.dispose()

      for (const name of await readdir(dataDir, { recursive: true })) {
        const content = await readFile(join(dataDir, name)).catch(() => Buffer.alloc(0))
        expect(content.includes('gsk_plain_text_check'), name).toBe(false)
      }
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  test('removing it falls back to the environment key, then to none; the OpenRouter key stays', async () => {
    t = await startTestEngine({
      secretEncryptor: new FakeKeychain(),
      summary: { environmentGroqApiKey: undefined }
    })
    await t.engine.saveOpenRouterApiKey('sk-or-v1-saved')
    await t.engine.saveGroqApiKey('gsk_saved')

    const settings = t.engine.removeGroqApiKey()

    expect(settings.groqApiKey).toBe('missing')
    expect(settings.openRouterApiKey).toBe('saved')
  })

  test('is refused when this Mac cannot encrypt it, or when it is blank', async () => {
    const keychain = new FakeKeychain()
    t = await startTestEngine({
      secretEncryptor: keychain,
      summary: { environmentGroqApiKey: undefined }
    })

    await expect(t.engine.saveGroqApiKey('   ')).rejects.toThrow('The Groq API key cannot be blank')
    keychain.available = false
    await expect(t.engine.saveGroqApiKey('gsk_saved')).rejects.toThrow(
      'The API key was not saved: this Mac cannot encrypt it (the Keychain is unavailable). ' +
        'Set GROQ_API_KEY in .env instead.'
    )
    expect(t.engine.getSettings().groqApiKey).toBe('missing')
  })

  test('a saved key that can no longer be decrypted fails the Summary with a way out', async () => {
    const keychain = new FakeKeychain()
    t = await startTestEngine({ fakeTranscript: transcript, secretEncryptor: keychain })
    await t.engine.saveGroqApiKey('gsk_saved')
    keychain.decryptError = new Error('Keychain item not found')
    t.useGroq()

    const meeting = await importUntilReady(t)

    expect(t.groq.requests).toHaveLength(0)
    expect(meeting.summaryFailureReason).toBe(
      'Could not decrypt the saved Groq API key (Keychain item not found). ' +
        'Save it again in Settings and generate the Summary again.'
    )
  })

  test('cannot be changed once the engine is closed', async () => {
    t = await startTestEngine({ secretEncryptor: new FakeKeychain() })
    await t.engine.close()

    const closed = 'The Meeting engine has been closed'
    expect(() => t!.engine.removeGroqApiKey()).toThrow(closed)
    await expect(t.engine.saveGroqApiKey('gsk_late')).rejects.toThrow(closed)
  })
})
