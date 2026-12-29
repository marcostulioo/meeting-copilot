import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createMeetingEngine,
  type MeetingEngine,
  type MeetingEngineOptions,
  type EngineEvent,
  type MeetingStage,
  type SecretEncryptor
} from '../../src/engine'
import { FakeLlmServer } from './fake-llm-server'
import models from '../../src/shared/models.json'
import {
  embeddingModelFiles,
  findDiarizationModels,
  findTestWhisperModel,
  findVadModel,
  missingDiarizationModelsMessage,
  missingEmbeddingModelMessage,
  missingModelMessage
} from './models'

export const fixturePath = (name: string): string => join(__dirname, '..', 'fixtures', name)

export const whisperModel = findTestWhisperModel()
export { missingModelMessage }

export const diarizationModels = findDiarizationModels()

export const embeddingModels = embeddingModelFiles()
export { missingEmbeddingModelMessage }
export { missingDiarizationModelsMessage }

export const fakeWhisperServer = join(__dirname, 'fake-whisper-server.mjs')

export const fakeDiarizationWorker = join(__dirname, 'fake-diarization-worker.mjs')

export const fakeEmbeddingWorker = join(__dirname, 'fake-embedding-worker.mjs')

/** How the fake embedding process answers (see fake-embedding-worker.mjs). */
export type FakeEmbedding = (
  { concepts: string[][] } | { fail: string } | { exit: number } | { hang: true }
) & { delayMs?: number }

/** How the fake Speaker separation process answers (see fake-diarization-worker.mjs). */
export type FakeDiarization =
  | { turns: { startMs: number; endMs: number; speaker: number }[] }
  | { fail: string }
  | { exit: number }
  | { hang: true }

/** A transcript segment as whisper-server's verbose_json gives it: times in seconds. */
export interface FakeSegment {
  start: number
  end: number
  text: string
}

/**
 * whisper-server's verbose JSON: what the fake whisper-server transcribes any audio to. Each
 * text gets the space whisper writes before every word, as whisper-server's would.
 */
export interface FakeTranscript {
  language: string
  segments: FakeSegment[]
}

/**
 * Prefixes each text with the space whisper writes before every word, so consecutive segments
 * never read as one word split in two.
 */
export const withWhisperSpaces = (segments: FakeSegment[]): FakeSegment[] =>
  segments.map((s) => ({ ...s, text: ` ${s.text}` }))

export interface TestEngine {
  engine: MeetingEngine
  dataDir: string
  /** The fake OpenRouter the engine summarizes with (unless the test overrode its URL). */
  llm: FakeLlmServer
  /** The fake Ollama, on this Mac, that `useOllama` points Settings at. */
  ollama: FakeLlmServer
  /** The fake Groq the engine's Groq base URL points at (unless the test overrode it). */
  groq: FakeLlmServer
  /** Switches Settings to Ollama with this model, served by the fake Ollama. */
  useOllama(model?: string): void
  /**
   * Switches Settings to Groq, served by the fake Groq, with Zero Data Retention confirmed unless
   * `zdrConfirmed` is false.
   */
  useGroq(options?: { model?: string; zdrConfirmed?: boolean }): void
  /** The process ID of the last fake Speaker separation process, once one has started. */
  fakeDiarizationPid(): Promise<number | undefined>
  /** The process ID of the last fake embedding process, once one has started. */
  fakeEmbeddingPid(): Promise<number | undefined>
  /** The texts of each request the fake embedding process got, in order. */
  embeddingRequests(): Promise<string[][]>
  events: EngineEvent[]
  /** Resolves with the stage event once the Meeting reaches `stage` (or rejects on another final stage). */
  waitForStage(meetingId: string, stage: MeetingStage): Promise<EngineEvent>
  /** Resolves with the next event that matches. */
  waitForEvent(predicate: (event: EngineEvent) => boolean): Promise<EngineEvent>
  dispose(): Promise<void>
}

type TranscriptionOverrides = Partial<MeetingEngineOptions['transcription']>
type SummaryOverrides = NonNullable<MeetingEngineOptions['summary']>
type DiarizationOverrides = Partial<NonNullable<MeetingEngineOptions['diarization']>>
type EmbeddingOverrides = Partial<NonNullable<MeetingEngineOptions['embedding']>>

export async function startTestEngine(
  overrides: {
    transcription?: TranscriptionOverrides
    /** Replaces Whisper with the fake whisper-server answering this transcript (no model needed). */
    fakeTranscript?: FakeTranscript
    summary?: SummaryOverrides
    /** What time it is for the engine, e.g. to give a Meeting a known date. */
    clock?: MeetingEngineOptions['clock']
    /** How often kept audio is checked against the retention Setting (default: hourly). */
    audioRetentionCheckIntervalMs?: number
    /**
     * Turns Speaker separation on: with the installed models (real sherpa-onnx) unless the
     * overrides say otherwise. Off by default, so other tests don't pay for it.
     */
    diarization?: DiarizationOverrides
    /** Replaces Speaker separation with the fake process behaving like this (no models needed). */
    fakeDiarization?: FakeDiarization
    /**
     * Turns search by meaning on: with the installed embedding model (real ONNX Runtime) unless
     * the overrides say otherwise. Off by default, so other tests don't pay for it.
     */
    embedding?: EmbeddingOverrides
    /** Replaces the embedding process with the fake one behaving like this (no model needed). */
    fakeEmbedding?: FakeEmbedding
    dataDir?: string
    /** Encrypts the saved API key, as the app's Keychain-backed safeStorage does. */
    secretEncryptor?: SecretEncryptor
    /** Remove the given data folder on dispose too (a folder made without one always is). */
    ownsDataDir?: boolean
  } = {}
): Promise<TestEngine> {
  const dataDir = overrides.dataDir ?? (await mkdtemp(join(tmpdir(), 'meeting-copilot-test-')))
  let fakeTranscription: TranscriptionOverrides = {}
  if (overrides.fakeTranscript) {
    const modelPath = join(dataDir, 'fake-model.json')
    const { language, segments } = overrides.fakeTranscript
    const body = { language, segments: withWhisperSpaces(segments) }
    await writeFile(modelPath, JSON.stringify({ inference: { body } }))
    fakeTranscription = { modelPath, whisperServerPath: fakeWhisperServer, vadModelPath: undefined }
  }
  let diarization = overrides.diarization
  if (overrides.fakeDiarization) {
    const behaviorPath = join(dataDir, 'fake-diarization.json')
    await writeFile(behaviorPath, JSON.stringify(overrides.fakeDiarization))
    diarization = {
      segmentationModelPath: behaviorPath,
      embeddingModelPath: behaviorPath,
      workerPath: fakeDiarizationWorker,
      ...diarization
    }
  }
  let embedding = overrides.embedding
  if (overrides.fakeEmbedding) {
    const behaviorPath = join(dataDir, 'fake-embedding.json')
    await writeFile(behaviorPath, JSON.stringify(overrides.fakeEmbedding))
    embedding = {
      modelPath: behaviorPath,
      tokenizerPath: behaviorPath,
      workerPath: fakeEmbeddingWorker,
      minSimilarity: 0.5,
      ...embedding
    }
  }
  const llm = await FakeLlmServer.start()
  const ollama = await FakeLlmServer.start()
  const groq = await FakeLlmServer.start()
  const summary: SummaryOverrides = {
    openRouterBaseUrl: llm.baseUrl,
    environmentApiKey: 'test-key',
    groqBaseUrl: groq.baseUrl,
    environmentGroqApiKey: 'test-groq-key',
    ...overrides.summary
  }
  const engine = createMeetingEngine({
    dataDir,
    transcription: {
      modelPath: whisperModel ?? 'missing-model.bin',
      vadModelPath: findVadModel(),
      idleTimeoutMs: 60_000,
      ...fakeTranscription,
      ...overrides.transcription
    },
    summary,
    clock: overrides.clock,
    audioRetentionCheckIntervalMs: overrides.audioRetentionCheckIntervalMs,
    secretEncryptor: overrides.secretEncryptor,
    ...(diarization && {
      diarization: {
        segmentationModelPath: diarizationModels?.segmentationModelPath ?? 'missing-model.onnx',
        embeddingModelPath: diarizationModels?.embeddingModelPath ?? 'missing-model.onnx',
        ...diarization
      }
    }),
    ...(embedding && {
      embedding: {
        ...(models.embedding && {
          modelPath: embeddingModels?.modelPath ?? 'missing-model.onnx',
          tokenizerPath: embeddingModels?.tokenizerPath ?? 'missing-tokenizer.json',
          modelName: models.embedding.name,
          queryPrefix: models.embedding.queryPrefix,
          passagePrefix: models.embedding.passagePrefix,
          maxTokens: models.embedding.maxTokens,
          minSimilarity: models.embedding.minSimilarity,
          contextSegments: models.embedding.contextSegments
        }),
        ...embedding
      }
    })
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
    llm,
    ollama,
    groq,
    useOllama(model = 'qwen3:8b') {
      engine.updateSettings({
        summaryProvider: 'ollama',
        ollamaBaseUrl: ollama.baseUrl,
        ollamaModel: model
      })
    },
    useGroq({ model, zdrConfirmed = true } = {}) {
      engine.updateSettings({
        summaryProvider: 'groq',
        groqZdrConfirmed: zdrConfirmed,
        ...(model !== undefined && { groqModel: model })
      })
    },
    async fakeDiarizationPid() {
      const pidFile = join(dataDir, 'fake-diarization.json.pid')
      return existsSync(pidFile) ? Number(await readFile(pidFile, 'utf8')) : undefined
    },
    async fakeEmbeddingPid() {
      const pidFile = join(dataDir, 'fake-embedding.json.pid')
      return existsSync(pidFile) ? Number(await readFile(pidFile, 'utf8')) : undefined
    },
    async embeddingRequests() {
      const log = join(dataDir, 'fake-embedding.json.requests.jsonl')
      if (!existsSync(log)) return []
      return (await readFile(log, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => (JSON.parse(line) as { texts: string[] }).texts)
    },
    events,
    waitForStage,
    waitForEvent,
    async dispose() {
      unsubscribe()
      await engine.close()
      await llm.close()
      await ollama.close()
      await groq.close()
      if (!overrides.dataDir || overrides.ownsDataDir)
        await rm(dataDir, { recursive: true, force: true })
    }
  }
}
