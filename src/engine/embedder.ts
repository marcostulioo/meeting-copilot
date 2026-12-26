import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { EmbeddingReply, EmbeddingRequest } from './embedding-protocol'
import type { EmbedderStopReason } from './types'

/**
 * A running embedding process, whatever started it: Electron's utilityProcess in the app, Node's
 * child_process in tests.
 */
export interface EmbeddingProcess {
  send(request: EmbeddingRequest): void
  onReply(listener: (reply: EmbeddingReply) => void): void
  /** Called once the process is gone, with how it ended (e.g. "exit code 1"). */
  onExit(listener: (how: string) => void): void
  kill(): void
  /** The OS process id, where known (evals read its footprint). */
  readonly pid?: number
}

/** Starts the process that runs the worker script at `workerPath`. */
export type StartEmbeddingProcess = (workerPath: string) => EmbeddingProcess

/** Starts the worker as a Node child process (vectors cross as typed arrays: advanced serialization). */
export const forkEmbeddingProcess: StartEmbeddingProcess = (workerPath) => {
  // Not the parent's execArgv (it may run under a test runner's loaders); gc on demand (see the
  // worker).
  const child = fork(workerPath, [], {
    execArgv: ['--expose-gc'],
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'pipe', 'ipc']
  })
  const errorOutput: string[] = []
  child.stderr?.on('data', (chunk: Buffer) => {
    errorOutput.push(...chunk.toString().split('\n').filter(Boolean))
    errorOutput.splice(0, Math.max(0, errorOutput.length - 3))
  })
  return {
    send: (request) => child.send(request),
    onReply: (listener) => child.on('message', (message) => listener(message as EmbeddingReply)),
    onExit(listener) {
      child.once('error', (error) => listener(error.message))
      child.once('exit', (code, signal) => {
        const how = signal ? `signal ${signal}` : `exit code ${code}`
        listener(errorOutput.length ? `${how}: ${errorOutput.join(' | ')}` : how)
      })
    },
    kill: () => child.kill(),
    pid: child.pid
  }
}

/** The worker script next to the engine: built JavaScript in the app, TypeScript in tests. */
export function defaultEmbeddingWorkerPath(): string {
  const built = join(__dirname, 'embedding-worker.js')
  return existsSync(built) ? built : join(__dirname, 'embedding-worker.ts')
}

export interface ProcessEmbedderOptions {
  modelPath: string
  tokenizerPath: string
  maxTokens: number
  threads: number
  workerPath: string
  startProcess: StartEmbeddingProcess
  /** How long the process stays up with no work. */
  idleTimeoutMs: number
  /** How long one request may take, model loading included, before the process is stopped. */
  requestTimeoutMs: number
  onStarted?: () => void
  onStopped?: (reason: EmbedderStopReason) => void
}

/** Who is waiting: a search the User is waiting on goes before indexing. */
export type EmbeddingPriority = 'query' | 'index'

interface Job {
  texts: string[]
  priority: EmbeddingPriority
  resolve: (vectors: Float32Array[]) => void
  reject: (error: Error) => void
}

/**
 * Turns texts into vectors in a separate process (see embedding-worker.ts), started on the first
 * request and stopped after `idleTimeoutMs` without one, so the model is in memory only while
 * there is work. One request runs at a time; searches go before indexing. `pause()` stops the
 * process at once (and fails what it was doing), to give its memory back while a Meeting is
 * recorded or processed.
 */
export class ProcessEmbedder {
  private process: EmbeddingProcess | undefined
  private readonly queue: Job[] = []
  private current: { id: number; job: Job } | undefined
  private nextId = 1
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private requestTimer: ReturnType<typeof setTimeout> | undefined
  /** Why each process this embedder stopped was stopped; one that just exits crashed. */
  private readonly stopReasons = new WeakMap<EmbeddingProcess, EmbedderStopReason>()
  private closed = false

  constructor(private readonly options: ProcessEmbedderOptions) {}

  /** Whether the process is up (loaded or loading the model). */
  get running(): boolean {
    return this.process !== undefined
  }

  embed(texts: string[], priority: EmbeddingPriority): Promise<Float32Array[]> {
    if (this.closed) return Promise.reject(new Error('The embedding process was closed'))
    if (texts.length === 0) return Promise.resolve([])
    return new Promise((resolve, reject) => {
      const job = { texts, priority, resolve, reject }
      if (priority === 'query') {
        const firstIndexJob = this.queue.findIndex((queued) => queued.priority === 'index')
        this.queue.splice(firstIndexJob < 0 ? this.queue.length : firstIndexJob, 0, job)
      } else this.queue.push(job)
      this.next()
    })
  }

  /** Stops the process now, failing the request it runs and every queued one. */
  pause(): void {
    this.stop('paused')
  }

  close(): void {
    this.closed = true
    this.stop('closed')
  }

  private stop(reason: EmbedderStopReason): void {
    clearTimeout(this.requestTimer)
    const failed = [...(this.current ? [this.current.job] : []), ...this.queue.splice(0)]
    this.current = undefined
    for (const job of failed) {
      job.reject(new Error(`The embedding process was stopped (${reason})`))
    }
    const stopping = this.process
    if (stopping) {
      // Forgotten at once, so a request made before it is gone starts a new process.
      this.process = undefined
      this.stopReasons.set(stopping, reason)
      stopping.kill()
    }
  }

  private next(): void {
    if (this.current || this.queue.length === 0) return
    clearTimeout(this.idleTimer)
    const job = this.queue.shift()!
    const id = this.nextId++
    this.current = { id, job }
    this.requestTimer = setTimeout(() => this.stop('timed-out'), this.options.requestTimeoutMs)
    const { modelPath, tokenizerPath, maxTokens, threads } = this.options
    this.ensureProcess().send({
      id,
      modelPath,
      tokenizerPath,
      maxTokens,
      threads,
      texts: job.texts
    })
  }

  private ensureProcess(): EmbeddingProcess {
    if (this.process) return this.process
    const child = this.options.startProcess(this.options.workerPath)
    this.process = child
    child.onReply((reply) => {
      const current = this.current
      if (this.process !== child || !current || reply.id !== current.id) return
      const { job } = current
      this.current = undefined
      clearTimeout(this.requestTimer)
      if (reply.type === 'vectors') job.resolve(reply.vectors)
      else job.reject(new Error(reply.message))
      this.afterJob()
    })
    child.onExit((how) => {
      if (this.process === child) {
        this.process = undefined
        clearTimeout(this.idleTimer)
        clearTimeout(this.requestTimer)
        if (this.current) {
          this.current.job.reject(new Error(`The embedding process stopped unexpectedly (${how})`))
          this.current = undefined
        }
      }
      this.options.onStopped?.(this.stopReasons.get(child) ?? 'crashed')
      this.next()
    })
    this.options.onStarted?.()
    return child
  }

  private afterJob(): void {
    if (this.queue.length > 0) {
      this.next()
      return
    }
    clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => this.stop('idle'), this.options.idleTimeoutMs)
  }
}
