import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Meeting } from '../../src/engine'
import {
  fixturePath,
  startTestEngine,
  withWhisperSpaces,
  type FakeSegment,
  type TestEngine
} from './engine'

// Engine tests that use these helpers run against a fake whisper-server
// (tests/support/fake-whisper-server.mjs), so they need no Whisper model.
const fakeWhisperServer = join(__dirname, 'fake-whisper-server.mjs')

/** One answer of the fake whisper-server to POST /inference. */
export interface FakeInferenceAnswer {
  status?: number
  body: string | object
  /** Waits this long before answering, to keep a Meeting in the transcribing stage. */
  delayMs?: number
}

/** How the fake whisper-server behaves; it reads this from the file passed as `--model`. */
export type FakeWhisperBehavior =
  | { exitOnStart: { code: number; output: string } }
  /** Listens but never reports ready, like a whisper-server still loading its model. */
  | { neverReady: true }
  | { inference: InferenceAnswers; inferenceByDurationMs?: AnswersByDuration }
  | { inference?: InferenceAnswers; inferenceByDurationMs: AnswersByDuration }
  /**
   * Transcribes each stretch of sound in the audio (non-zero samples apart by 300 ms of zeros) as
   * a segment "<frequency> Hz" at its time in the uploaded audio, e.g. " 440 Hz" for `tone(ms)`.
   * Audio of a duration in `inferenceByDurationMs` gets that answer instead.
   */
  | { describeSound: { delayMs?: number }; inferenceByDurationMs?: AnswersByDuration }

/** The nth request gets the nth answer (the last one repeats). */
type InferenceAnswers = FakeInferenceAnswer | FakeInferenceAnswer[]
/** Answers chosen by the uploaded WAV's duration in ms, e.g. one per live Channel. */
type AnswersByDuration = Record<number, FakeInferenceAnswer>

/** A test engine whose whisper-server is the fake one. */
export interface FakeWhisperTestEngine extends TestEngine {
  /**
   * The form fields of every request the fake whisper-server got so far, in order (all but the
   * audio file), e.g. `{ response_format: 'verbose_json', prompt: '…' }`.
   */
  whisperRequests(): Promise<Record<string, string>[]>
}

/**
 * Starts an engine whose whisper-server behaves as `behavior` says; `overrides` sets up the rest
 * of it (e.g. Speaker separation). Its data folder is a new one the engine owns, unless
 * `overrides.dataDir` names one (e.g. to start the next engine after a crash).
 */
export async function startWithFakeWhisperServer(
  behavior: FakeWhisperBehavior,
  overrides: Omit<Parameters<typeof startTestEngine>[0] & {}, 'transcription' | 'ownsDataDir'> & {
    /** How long the fake whisper-server stays up with no work (the test engine's default: 60 s). */
    whisperIdleTimeoutMs?: number
  } = {}
): Promise<FakeWhisperTestEngine> {
  const dataDir = overrides.dataDir ?? (await mkdtemp(join(tmpdir(), 'meeting-copilot-test-')))
  const modelPath = join(dataDir, `fake-model-${randomUUID()}.json`)
  await writeFile(modelPath, JSON.stringify(behavior))
  const t = await startTestEngine({
    ...overrides,
    dataDir,
    ownsDataDir: !overrides.dataDir,
    transcription: {
      modelPath,
      whisperServerPath: fakeWhisperServer,
      vadModelPath: undefined,
      ...(overrides.whisperIdleTimeoutMs !== undefined && {
        idleTimeoutMs: overrides.whisperIdleTimeoutMs
      })
    }
  })
  const requestsFile = `${modelPath}.requests.jsonl`
  return {
    ...t,
    async whisperRequests() {
      if (!existsSync(requestsFile)) return []
      const lines = (await readFile(requestsFile, 'utf8')).split('\n').filter(Boolean)
      return lines.map((line) => JSON.parse(line) as Record<string, string>)
    }
  }
}

/** A test engine with a models folder of fake Whisper models (see `startWithFakeModels`). */
export interface FakeModelsTestEngine extends TestEngine {
  /** The models folder: the engine lists and picks Whisper models from it. */
  modelsDir: string
  /** The form fields of every request whisper-server got while running with model `file`. */
  whisperRequestsTo(file: string): Promise<Record<string, string>[]>
}

/**
 * Starts an engine whose models folder holds fake Whisper models under real model file names
 * (e.g. `ggml-small.bin`), each one telling the fake whisper-server how to behave while it runs
 * with that model. The first one is the model the engine starts with (its default).
 */
export async function startWithFakeModels(
  models: Record<string, FakeWhisperBehavior>,
  overrides: Omit<Parameters<typeof startTestEngine>[0] & {}, 'transcription' | 'ownsDataDir'> = {}
): Promise<FakeModelsTestEngine> {
  const dataDir = overrides.dataDir ?? (await mkdtemp(join(tmpdir(), 'meeting-copilot-test-')))
  const modelsDir = join(dataDir, 'models')
  await mkdir(modelsDir, { recursive: true })
  for (const [file, behavior] of Object.entries(models)) {
    await writeFile(join(modelsDir, file), JSON.stringify(behavior))
  }
  const t = await startTestEngine({
    ...overrides,
    dataDir,
    ownsDataDir: !overrides.dataDir,
    transcription: {
      modelPath: join(modelsDir, Object.keys(models)[0]),
      whisperServerPath: fakeWhisperServer,
      vadModelPath: undefined
    }
  })
  return {
    ...t,
    modelsDir,
    async whisperRequestsTo(file) {
      const requestsFile = join(modelsDir, `${file}.requests.jsonl`)
      if (!existsSync(requestsFile)) return []
      const lines = (await readFile(requestsFile, 'utf8')).split('\n').filter(Boolean)
      return lines.map((line) => JSON.parse(line) as Record<string, string>)
    }
  }
}

/**
 * whisper-server's answer with `segments` as the transcript, each text with whisper's leading
 * space (see `withWhisperSpaces`); to simulate a split word, answer with a body of your own.
 */
export const transcriptAnswer = (
  segments: FakeSegment[],
  language = 'portuguese'
): FakeInferenceAnswer => ({
  body: { language, segments: withWhisperSpaces(segments) }
})

/**
 * Starts an engine whose whisper-server transcribes the nth import as the nth transcript,
 * so tests can choose what each Meeting says.
 */
export function startWithTranscripts(
  ...transcripts: FakeSegment[][]
): Promise<FakeWhisperTestEngine> {
  return startWithFakeWhisperServer({ inference: transcripts.map((s) => transcriptAnswer(s)) })
}

/** Imports the fixture and waits for its Final Transcript. Import one at a time to keep the order. */
export async function importReady(t: TestEngine): Promise<Meeting> {
  const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await t.waitForStage(meeting.id, 'ready')
  return meeting
}
