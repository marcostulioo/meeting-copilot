import { afterEach, describe, expect, test } from 'vitest'
import { appendBothInFrames, appendInFrames, concat, tone, zeros } from '../support/pcm'
import {
  importReady,
  startWithFakeWhisperServer,
  transcriptAnswer,
  type FakeWhisperTestEngine
} from '../support/fake-whisper'

let t: FakeWhisperTestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const speech = transcriptAnswer([{ start: 0, end: 2, text: 'Bom dia.' }])

describe('the Vocabulary', () => {
  test('reaches whisper-server as the initial prompt, carried to every 30 s window', async () => {
    t = await startWithFakeWhisperServer({ inference: speech })
    t.engine.updateSettings({ vocabulary: ['Ana Beatriz', 'Kubernetes', 'OKR'] })

    await importReady(t)

    expect(await t.whisperRequests()).toEqual([
      expect.objectContaining({
        prompt: 'Ana Beatriz, Kubernetes, OKR.',
        carry_initial_prompt: 'true'
      })
    ])
  })

  test('reaches whisper-server for both Channels of a live Meeting', async () => {
    t = await startWithFakeWhisperServer({ inference: speech })
    t.engine.updateSettings({ vocabulary: ['Thaynara', 'Zabbix'] })

    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, { microphone: tone(1_000), system: tone(1_000) })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    const prompts = (await t.whisperRequests()).map((request) => request.prompt)
    expect(prompts).toEqual(['Thaynara, Zabbix.', 'Thaynara, Zabbix.'])
  })

  test('reaches whisper-server for the Provisional Transcript, changed mid-Meeting too', async () => {
    t = await startWithFakeWhisperServer({ describeSound: {} })
    t.engine.updateSettings({ vocabulary: ['Thaynara'] })
    const meeting = await t.engine.startMeeting()
    const provisionalCount = (): number =>
      t!.events.filter((event) => event.type === 'provisional-segments').length

    // A phrase and a pause: the pause ends a chunk, which is transcribed while recording.
    appendInFrames(t.engine, meeting.id, 'microphone', concat(tone(3_000, 440), zeros(2_000)))
    await t.waitForEvent(() => provisionalCount() === 1)
    t.engine.updateSettings({ vocabulary: ['Thaynara', 'Zabbix'] })
    appendInFrames(t.engine, meeting.id, 'microphone', concat(tone(3_000, 660), zeros(2_000)))
    await t.waitForEvent(() => provisionalCount() === 2)

    const prompts = (await t.whisperRequests()).map((request) => request.prompt)
    expect(prompts).toEqual(['Thaynara.', 'Thaynara, Zabbix.'])
  })

  test('sends no prompt while it is empty', async () => {
    t = await startWithFakeWhisperServer({ inference: speech })

    await importReady(t)
    t.engine.updateSettings({ vocabulary: ['Kubernetes'] })
    t.engine.updateSettings({ vocabulary: [] })
    await importReady(t)

    const requests = await t.whisperRequests()
    expect(requests).toHaveLength(2)
    for (const request of requests) {
      expect(request).not.toHaveProperty('prompt')
      expect(request).not.toHaveProperty('carry_initial_prompt')
    }
  })

  test('is stored tidied: terms trimmed, inner spaces collapsed, blanks and repeats dropped', async () => {
    t = await startWithFakeWhisperServer({ inference: speech })

    const settings = t.engine.updateSettings({
      vocabulary: ['  Ana   Beatriz ', '', 'kubernetes', 'Kubernetes', '   ', 'OKR\n']
    })

    expect(settings.vocabulary).toEqual(['Ana Beatriz', 'kubernetes', 'OKR'])
    expect(settings.vocabularyInPrompt).toBe(3)
  })

  test.each([
    ['Kubernetes', 'The Vocabulary must be a list of terms'],
    [['Kubernetes', 42], 'Each Vocabulary term must be text'],
    [['x'.repeat(61)], 'A Vocabulary term can have at most 60 characters'],
    [
      Array.from({ length: 201 }, (_, i) => `term ${i}`),
      'The Vocabulary can have at most 200 terms'
    ]
  ])('refuses %j', async (vocabulary, reason) => {
    t = await startWithFakeWhisperServer({ inference: speech })

    expect(() => t!.engine.updateSettings({ vocabulary: vocabulary as string[] })).toThrow(reason)
    expect(t.engine.getSettings().vocabulary).toEqual([])
  })

  test("only the first terms that fit Whisper's prompt are sent, never part of one", async () => {
    t = await startWithFakeWhisperServer({ inference: speech })
    // 30 terms of 9 characters: "Termo 01, " takes 10 bytes, so 22 terms make a 219-byte
    // prompt and a 23rd would take it past the 223 bytes that always fit.
    const vocabulary = Array.from(
      { length: 30 },
      (_, i) => `Termo ${String(i + 1).padStart(2, '0')}`
    )

    const settings = t.engine.updateSettings({ vocabulary })
    await importReady(t)

    expect(settings.vocabulary).toEqual(vocabulary)
    expect(settings.vocabularyInPrompt).toBe(22)
    const [{ prompt }] = await t.whisperRequests()
    expect(prompt).toBe(`${vocabulary.slice(0, 22).join(', ')}.`)
  })

  test('counts bytes, not characters: accented names take more room', async () => {
    t = await startWithFakeWhisperServer({ inference: speech })
    // "Conceição 01" is 12 characters but 14 bytes in UTF-8: with ", " each term takes 16
    // bytes, so 14 terms make a 223-byte prompt, the most that fits. Counting characters
    // would have let 16 in, past the limit.
    const vocabulary = Array.from(
      { length: 30 },
      (_, i) => `Conceição ${String(i + 1).padStart(2, '0')}`
    )

    expect(t.engine.updateSettings({ vocabulary }).vocabularyInPrompt).toBe(14)
    await importReady(t)
    const [{ prompt }] = await t.whisperRequests()
    expect(prompt).toBe(`${vocabulary.slice(0, 14).join(', ')}.`)
  })
})
