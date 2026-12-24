import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import {
  importReady,
  startWithFakeModels,
  transcriptAnswer,
  type FakeModelsTestEngine,
  type FakeWhisperBehavior
} from '../support/fake-whisper'

const engines: FakeModelsTestEngine[] = []
afterEach(async () => {
  for (const engine of engines.reverse()) await engine.dispose()
  engines.length = 0
})

const DEFAULT_MODEL = 'ggml-large-v3-turbo-q5_0.bin'
const SMALL = 'ggml-small.bin'
const TURBO_F16 = 'ggml-large-v3-turbo.bin'

/** A fake model that transcribes any audio as `text`, so a transcript says which model made it. */
const saying = (text: string, delayMs = 0): FakeWhisperBehavior => ({
  inference: { ...transcriptAnswer([{ start: 0, end: 2, text }]), delayMs }
})

/** An engine whose models folder holds the default model and the small one, not turbo f16. */
async function start(
  overrides: Parameters<typeof startWithFakeModels>[1] = {},
  models: Record<string, FakeWhisperBehavior> = {
    [DEFAULT_MODEL]: saying('Dito pelo turbo.'),
    [SMALL]: saying('Dito pelo small.')
  }
): Promise<FakeModelsTestEngine> {
  const t = await startWithFakeModels(models, overrides)
  engines.push(t)
  return t
}

const transcriptOf = async (t: FakeModelsTestEngine): Promise<string[]> => {
  const meeting = await importReady(t)
  return t.engine.getMeeting(meeting.id)!.finalTranscript.map((s) => s.text)
}

const stops = (events: EngineEvent[]): EngineEvent[] =>
  events.filter((e) => e.type === 'transcriber-stopped')

describe('the transcription model', () => {
  test('Settings list the known models, which are installed, and how to download the others', async () => {
    const t = await start()

    const { transcriptionModel, transcriptionModels } = t.engine.getSettings()

    expect(transcriptionModel).toBeNull()
    expect(transcriptionModels.map((m) => [m.file, m.installed, m.default])).toEqual([
      [DEFAULT_MODEL, true, true],
      [TURBO_F16, false, false],
      [SMALL, true, false]
    ])
    const small = transcriptionModels.find((m) => m.file === SMALL)!
    // From the WER eval (evals/results/wer.md) and a footprint measure while transcribing.
    expect(small).toMatchObject({ name: 'Small', werPercent: 11.2, realTimeFactor: 0.035 })
    expect(small.sizeMb).toBeGreaterThan(0)
    expect(small.memoryMb).toBeGreaterThan(0)
    expect(transcriptionModels.find((m) => m.file === TURBO_F16)?.downloadCommand).toBe(
      `npm run setup:models -- --whisper ${TURBO_F16}`
    )
  })

  test('is the default model until the User picks another', async () => {
    const t = await start()

    expect(await transcriptOf(t)).toEqual(['Dito pelo turbo.'])
    expect(await t.whisperRequestsTo(DEFAULT_MODEL)).toHaveLength(1)
  })

  test('picked in Settings, transcribes the next Meeting, restarting whisper-server with it', async () => {
    const t = await start()
    await transcriptOf(t)

    const settings = t.engine.updateSettings({ transcriptionModel: SMALL })

    expect(settings.transcriptionModel).toBe(SMALL)
    expect(await transcriptOf(t)).toEqual(['Dito pelo small.'])
    expect(await t.whisperRequestsTo(SMALL)).toHaveLength(1)
    expect(stops(t.events)).toEqual([{ type: 'transcriber-stopped', reason: 'model-changed' }])
    expect(t.events.filter((e) => e.type === 'transcriber-started')).toHaveLength(2)
  })

  test('changing it lets a transcription already running finish with the model it started with', async () => {
    const t = await start(
      {},
      { [DEFAULT_MODEL]: saying('Dito pelo turbo.', 1_000), [SMALL]: saying('Dito pelo small.') }
    )
    const first = importReady(t)
    await t.waitForEvent((e) => e.type === 'transcriber-started')

    t.engine.updateSettings({ transcriptionModel: SMALL })
    const second = await transcriptOf(t)

    const firstMeeting = await first
    expect(t.engine.getMeeting(firstMeeting.id)!.finalTranscript[0].text).toBe('Dito pelo turbo.')
    expect(second).toEqual(['Dito pelo small.'])
    await t.waitForEvent((e) => e.type === 'transcriber-stopped')
    expect(stops(t.events)).toEqual([{ type: 'transcriber-stopped', reason: 'model-changed' }])
  })

  test('is kept across restarts', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const first = await start({ dataDir })
      first.engine.updateSettings({ transcriptionModel: SMALL })
      await first.dispose()
      engines.pop()

      const next = await start({ dataDir })

      expect(next.engine.getSettings().transcriptionModel).toBe(SMALL)
      expect(await transcriptOf(next)).toEqual(['Dito pelo small.'])
    } finally {
      for (const engine of engines.splice(0)) await engine.dispose()
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  test('picking one that is not downloaded is refused with the command that downloads it', async () => {
    const t = await start()

    expect(() => t.engine.updateSettings({ transcriptionModel: TURBO_F16 })).toThrow(
      `npm run setup:models -- --whisper ${TURBO_F16}`
    )
    expect(t.engine.getSettings().transcriptionModel).toBeNull()
  })

  test.each([['ggml-medium.bin'], ['../ggml-small.bin'], [''], [42]])(
    'refuses %j, which is not a known model',
    async (value) => {
      const t = await start()

      expect(() => t.engine.updateSettings({ transcriptionModel: value as string })).toThrow(
        'The transcription model must be one of'
      )
    }
  )

  test('going back to null uses the default model again', async () => {
    const t = await start()
    t.engine.updateSettings({ transcriptionModel: SMALL })

    t.engine.updateSettings({ transcriptionModel: null })

    expect(await transcriptOf(t)).toEqual(['Dito pelo turbo.'])
  })

  test('a picked model deleted from the folder fails the Meeting, saying how to download it again', async () => {
    const t = await start()
    t.engine.updateSettings({ transcriptionModel: SMALL })
    await rm(join(t.modelsDir, SMALL))

    const meeting = await t.engine.importFile(
      join(__dirname, '..', 'fixtures', 'planning-pt-br.m4a')
    )
    const failed = await t.waitForEvent(
      (e) =>
        e.type === 'meeting-stage-changed' && e.meetingId === meeting.id && e.stage === 'failed'
    )

    expect(failed).toMatchObject({
      reason: expect.stringContaining(`npm run setup:models -- --whisper ${SMALL}`)
    })
    expect(
      t.engine.getSettings().transcriptionModels.find((m) => m.file === SMALL)?.installed
    ).toBe(false)
  })
})
