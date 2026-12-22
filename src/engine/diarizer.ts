import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { readWavLayout } from './audio-decoder'
import type { DiarizationReply, DiarizationRequest, SpeakerTurn } from './diarization-protocol'

export type { SpeakerTurn }

/** How long one separation may take, and what stops it early. */
export interface DiarizeLimits {
  timeBudgetMs: number
  signal: AbortSignal
}

/** Tells the voices in a recording apart. */
export interface Diarizer {
  /**
   * The Speaker turns of a 16 kHz mono 16-bit WAV file. Rejects when separation fails, takes
   * longer than the time budget or the signal aborts.
   */
  diarize(wavPath: string, limits: DiarizeLimits): Promise<SpeakerTurn[]>
}

const stopped = (): Error => new Error('Speaker separation was stopped')

/**
 * A running Speaker separation process, whatever started it: Electron's utilityProcess in the
 * app, Node's child_process in tests.
 */
export interface DiarizationProcess {
  send(request: DiarizationRequest): void
  onReply(listener: (reply: DiarizationReply) => void): void
  /** Called once the process is gone, with how it ended (e.g. "exit code 1"). */
  onExit(listener: (how: string) => void): void
  kill(): void
}

/** Starts the process that runs the worker script at `workerPath`. */
export type StartDiarizationProcess = (workerPath: string) => DiarizationProcess

/** Starts the worker as a Node child process. */
export const forkDiarizationProcess: StartDiarizationProcess = (workerPath) => {
  // No inherited execArgv: the parent may run under a test runner's loaders.
  const child = fork(workerPath, [], { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  const errorOutput: string[] = []
  child.stderr?.on('data', (chunk: Buffer) => {
    errorOutput.push(...chunk.toString().split('\n').filter(Boolean))
    errorOutput.splice(0, Math.max(0, errorOutput.length - 3))
  })
  return {
    send: (request) => child.send(request),
    onReply: (listener) => child.on('message', (message) => listener(message as DiarizationReply)),
    onExit(listener) {
      child.once('error', (error) => listener(error.message))
      child.once('exit', (code, signal) => {
        const how = signal ? `signal ${signal}` : `exit code ${code}`
        listener(errorOutput.length ? `${how}: ${errorOutput.join(' | ')}` : how)
      })
    },
    kill: () => child.kill()
  }
}

/**
 * The worker script next to the engine: the built JavaScript in the app, the TypeScript source
 * (run with Node's type stripping) in tests.
 */
export function defaultDiarizationWorkerPath(): string {
  const built = join(__dirname, 'diarization-worker.js')
  return existsSync(built) ? built : join(__dirname, 'diarization-worker.ts')
}

export interface ProcessDiarizerOptions {
  segmentationModelPath: string
  embeddingModelPath: string
  threshold: number
  workerPath: string
  startProcess: StartDiarizationProcess
}

/**
 * Runs each separation in a fresh process (see diarization-worker.ts) and kills it once it
 * answers, so voice embeddings never outlive the job (ADR 0004). One job runs at a time, so
 * several imports never load the models more than once at the same moment.
 */
export class ProcessDiarizer implements Diarizer {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: ProcessDiarizerOptions) {}

  diarize(wavPath: string, limits: DiarizeLimits): Promise<SpeakerTurn[]> {
    const job = this.queue.then(() => this.run(wavPath, limits))
    this.queue = job.catch(() => undefined)
    return job
  }

  private async run(
    wavPath: string,
    { timeBudgetMs, signal }: DiarizeLimits
  ): Promise<SpeakerTurn[]> {
    const { segmentationModelPath, embeddingModelPath, threshold, workerPath, startProcess } =
      this.options
    for (const model of [segmentationModelPath, embeddingModelPath]) {
      if (!existsSync(model)) {
        throw new Error(
          `Speaker separation model not found at ${model}. Run \`npm run setup:models\`.`
        )
      }
    }
    // The header is read here, in tested code; the worker only converts the samples. (sherpa-onnx's
    // own WAV reader rejects the extensible "fmt " chunk afconvert writes.)
    const wav = await readWavLayout(wavPath)
    if (wav.channels !== 1 || wav.bitsPerSample !== 16) {
      throw new Error(
        `Speaker separation needs mono 16-bit audio, got ${wav.channels} channels of ${wav.bitsPerSample} bits`
      )
    }
    if (signal.aborted) throw stopped()

    return new Promise((resolve, reject) => {
      const child = startProcess(workerPath)
      let settled = false
      const finish = (error: Error | null, turns?: SpeakerTurn[]): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        child.kill()
        if (error) reject(error)
        else resolve(turns!)
      }
      const stop = (): void => finish(stopped())
      const timer = setTimeout(
        () => finish(new Error(`Speaker separation took longer than ${timeBudgetMs / 1000} s`)),
        timeBudgetMs
      )
      signal.addEventListener('abort', stop)
      child.onReply((reply) =>
        reply.type === 'turns' ? finish(null, reply.turns) : finish(new Error(reply.message))
      )
      child.onExit((how) => finish(new Error(`Speaker separation stopped unexpectedly (${how})`)))
      child.send({
        wavPath,
        samples: {
          byteOffset: wav.dataOffset,
          byteLength: wav.dataBytes,
          sampleRate: wav.sampleRate
        },
        segmentationModelPath,
        embeddingModelPath,
        threshold,
        numThreads: Math.min(4, availableParallelism())
      })
    })
  }
}
