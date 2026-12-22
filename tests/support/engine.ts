import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import models from '../../src/shared/models.json'
import {
  createMeetingEngine,
  type MeetingEngine,
  type MeetingEngineOptions,
  type EngineEvent,
  type MeetingStage
} from '../../src/engine'

export const fixturePath = (name: string): string => join(__dirname, '..', 'fixtures', name)

const appModelsDir = join(homedir(), 'Library', 'Application Support', 'Meeting Copilot', 'models')

/**
 * The Whisper model the tests run with: MEETING_COPILOT_TEST_WHISPER_MODEL if set,
 * otherwise the small test model or the default model from the app's models folder.
 */
export function findTestWhisperModel(): string | undefined {
  const candidates = [
    process.env.MEETING_COPILOT_TEST_WHISPER_MODEL,
    join(appModelsDir, models.testWhisper.file),
    join(appModelsDir, models.whisper.file)
  ]
  return candidates.find((path): path is string => !!path && existsSync(path))
}

export function findVadModel(): string | undefined {
  const path = join(appModelsDir, models.vad.file)
  return existsSync(path) ? path : undefined
}

export const whisperModel = findTestWhisperModel()

export const missingModelMessage =
  'requires a Whisper model: run `npm run setup:models` or set MEETING_COPILOT_TEST_WHISPER_MODEL'

if (!whisperModel) {
  console.warn(`[meeting-copilot] Skipping engine tests that ${missingModelMessage}`)
}

export interface TestEngine {
  engine: MeetingEngine
  dataDir: string
  events: EngineEvent[]
  /** Resolves with the stage event once the Meeting reaches `stage` (or rejects on another final stage). */
  waitForStage(meetingId: string, stage: MeetingStage): Promise<EngineEvent>
  /** Resolves with the next event that matches. */
  waitForEvent(predicate: (event: EngineEvent) => boolean): Promise<EngineEvent>
  dispose(): Promise<void>
}

type TranscriptionOverrides = Partial<MeetingEngineOptions['transcription']>

export async function startTestEngine(
  overrides: { transcription?: TranscriptionOverrides; dataDir?: string } = {}
): Promise<TestEngine> {
  const dataDir = overrides.dataDir ?? (await mkdtemp(join(tmpdir(), 'meeting-copilot-test-')))
  const engine = createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: whisperModel ?? 'missing-model.bin',
      vadModelPath: findVadModel(),
      idleTimeoutMs: 60_000,
      ...overrides.transcription
    }
  })

  const events: EngineEvent[] = []
  const waiters = new Set<(event: EngineEvent) => void>()
  const unsubscribe = engine.subscribe((event) => {
    events.push(event)
    for (const waiter of [...waiters]) waiter(event)
  })

  function waitForEvent(predicate: (event: EngineEvent) => boolean): Promise<EngineEvent> {
    const seen = events.find(predicate)
    if (seen) return Promise.resolve(seen)
    return new Promise((resolve) => {
      const waiter = (event: EngineEvent): void => {
        if (!predicate(event)) return
        waiters.delete(waiter)
        resolve(event)
      }
      waiters.add(waiter)
    })
  }

  async function waitForStage(meetingId: string, stage: MeetingStage): Promise<EngineEvent> {
    const event = await waitForEvent(
      (e) =>
        e.type === 'meeting-stage-changed' &&
        e.meetingId === meetingId &&
        (e.stage === stage || e.stage === 'ready' || e.stage === 'failed')
    )
    if (event.type === 'meeting-stage-changed' && event.stage !== stage) {
      throw new Error(
        `Meeting reached "${event.stage}" instead of "${stage}"${event.reason ? `: ${event.reason}` : ''}`
      )
    }
    return event
  }

  return {
    engine,
    dataDir,
    events,
    waitForStage,
    waitForEvent,
    async dispose() {
      unsubscribe()
      await engine.close()
      if (!overrides.dataDir) await rm(dataDir, { recursive: true, force: true })
    }
  }
}
