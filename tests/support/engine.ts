import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createMeetingEngine,
  type MeetingEngine,
  type MeetingEngineOptions,
  type EngineEvent,
  type MeetingStage
} from '../../src/engine'
import { findTestWhisperModel, findVadModel, missingModelMessage } from './models'

export const fixturePath = (name: string): string => join(__dirname, '..', 'fixtures', name)

export const whisperModel = findTestWhisperModel()
export { missingModelMessage }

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
  overrides: {
    transcription?: TranscriptionOverrides
    dataDir?: string
    /** Remove the given data folder on dispose too (a folder made without one always is). */
    ownsDataDir?: boolean
  } = {}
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
      if (!overrides.dataDir || overrides.ownsDataDir) await rm(dataDir, { recursive: true, force: true })
    }
  }
}
