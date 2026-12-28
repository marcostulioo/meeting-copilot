import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { get } from 'node:http'
import { createServer } from 'node:net'
import type { ServerRegistry } from './server-registry'
import type { TranscriberStopReason } from './types'

export interface WhisperSidecarOptions {
  serverPath: string
  /**
   * The model to load, read each time a server starts and before each piece of work: when it
   * changes, the running server is replaced as soon as the work it is doing is done.
   */
  modelPath: () => string
  /** What to tell the User when the model is not there, e.g. the command that downloads it. */
  missingModelHint?: (modelPath: string) => string
  vadModelPath?: string
  /** Spoken language passed to whisper-server, or "auto". */
  language: string
  /** How long the server stays up with no work before it is stopped. */
  idleTimeoutMs: number
  onStarted?: (url: string) => void
  onStopped?: (reason: TranscriberStopReason) => void
  /**
   * Where each running server is recorded, so the next run can stop one this run leaves behind
   * (force quit, crash). Servers it recorded earlier are stopped when the sidecar is made.
   */
  registry?: ServerRegistry
}

interface RunningServer {
  process: ChildProcess
  url: string
  /** The model it loaded. */
  modelPath: string
  /** Pieces of work running against it. */
  users: number
  ready: boolean
  /** Set when we asked the process to stop; absent means an exit is a crash. */
  stopReason?: TranscriberStopReason
  /** Rejects with `exitError` when the process exits; every piece of work races against it. */
  lost: Promise<never>
  exitError?: Error
  exited: Promise<void>
}

const OUTPUT_LINES_KEPT = 20
const STOP_GRACE_MS = 5_000
// Generous: the first whisper-server start on a Mac compiles Metal shaders for several seconds.
const STARTUP_TIMEOUT_MS = 60_000
const EXIT_REPORT_GRACE_MS = 1_000

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref())

/**
 * Owns the whisper-server child process (ADR 0002): starts it on demand on a free
 * localhost port, reuses it while there is work, stops it after an idle timeout, and
 * turns an unexpected exit into a rejected piece of work instead of a crash.
 */
export class WhisperSidecar {
  /** The server new work goes to. */
  private server: RunningServer | undefined
  /** Every process not yet exited, including ones being stopped. */
  private readonly live = new Set<RunningServer>()
  private starting: Promise<RunningServer> | undefined
  private busy = 0
  private idleTimer: NodeJS.Timeout | undefined
  private closed = false
  /** Aborted by close(), so a server still starting is given up at once. */
  private readonly closing = new AbortController()

  constructor(private readonly options: WhisperSidecarOptions) {
    options.registry?.stopOrphans()
  }

  /** Runs `work` against a ready server, starting one if needed. */
  async use<T>(work: (url: string) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error('The transcriber has been closed')
    this.busy++
    this.clearIdleTimer()
    try {
      const server = await this.ensureStarted()
      server.users++
      try {
        return await Promise.race([work(server.url), server.lost])
      } catch (error) {
        // A dying server usually breaks the socket (ECONNRESET) before its exit is
        // reported. Give the exit a moment to arrive so the reason names the crash.
        await Promise.race([server.exited, delay(EXIT_REPORT_GRACE_MS)])
        throw server.exitError ?? error
      } finally {
        server.users--
        // Replaced by a server with another model while this work ran: its last work is done.
        if (server !== this.server && server.users === 0 && this.live.has(server)) {
          void this.stop(server, 'model-changed')
        }
      }
    } finally {
      this.busy--
      if (this.busy === 0 && !this.closed) this.scheduleIdleStop()
    }
  }

  /**
   * Stops whisper-server now if it has no work, as its idle timeout would later; does nothing
   * while it has some. Resolves once the servers it stopped have exited.
   */
  async stopIfIdle(): Promise<void> {
    if (this.busy > 0) return
    this.clearIdleTimer()
    await Promise.all([...this.live].map((server) => this.stop(server, 'idle')))
  }

  async close(): Promise<void> {
    this.closed = true
    this.closing.abort()
    this.clearIdleTimer()
    await this.starting?.catch(() => undefined)
    await Promise.all([...this.live].map((server) => this.stop(server, 'closed')))
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = undefined
  }

  private scheduleIdleStop(): void {
    this.clearIdleTimer()
    this.idleTimer = setTimeout(() => {
      if (this.server && this.busy === 0) void this.stop(this.server, 'idle')
    }, this.options.idleTimeoutMs)
    this.idleTimer.unref()
  }

  private ensureStarted(): Promise<RunningServer> {
    const current = this.server
    if (current && current.modelPath !== this.options.modelPath()) {
      // New work goes to a server with the new model; this one finishes what it is doing first.
      this.server = undefined
      if (current.users === 0) void this.stop(current, 'model-changed')
    }
    if (this.server) return Promise.resolve(this.server)
    this.starting ??= this.start().finally(() => {
      this.starting = undefined
    })
    return this.starting
  }

  private async start(): Promise<RunningServer> {
    const { serverPath, vadModelPath, language } = this.options
    const modelPath = this.options.modelPath()
    if (!existsSync(modelPath)) {
      const hint = this.options.missingModelHint?.(modelPath) ?? 'npm run setup:models'
      throw new Error(`Whisper model not found at ${modelPath}. Run \`${hint}\`.`)
    }

    const port = await findFreePort()
    const url = `http://127.0.0.1:${port}`
    const args = ['--model', modelPath, '--language', language, '--host', '127.0.0.1', '--port', String(port)]
    if (vadModelPath && existsSync(vadModelPath)) args.push('--vad', '--vad-model', vadModelPath)

    const child = spawn(serverPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const { pid } = child
    if (pid !== undefined) this.options.registry?.add({ pid, serverPath, port })
    const output: string[] = []
    const keepOutput = (chunk: Buffer): void => {
      output.push(...chunk.toString().split('\n').filter(Boolean))
      output.splice(0, Math.max(0, output.length - OUTPUT_LINES_KEPT))
    }
    child.stdout?.on('data', keepOutput)
    child.stderr?.on('data', keepOutput)

    let markExited = (): void => {}
    let rejectLost = (_error: Error): void => {}
    let failStartup = (_error: Error): void => {}
    const server: RunningServer = {
      process: child,
      url,
      modelPath,
      users: 0,
      ready: false,
      exited: new Promise((resolve) => (markExited = resolve)),
      lost: new Promise((_, reject) => (rejectLost = reject))
    }
    server.lost.catch(() => {}) // only matters to work racing against it
    const startupFailed = new Promise<never>((_, reject) => (failStartup = reject))

    this.live.add(server)
    child.once('error', (error: NodeJS.ErrnoException) => {
      // Spawning failed (e.g. ENOENT), so no "exit" event will follow.
      this.live.delete(server)
      markExited()
      failStartup(
        error.code === 'ENOENT'
          ? new Error(`whisper-server not found at "${serverPath}". Install it with \`brew install whisper.cpp\`.`)
          : error
      )
    })
    child.once('exit', (code, signal) => {
      if (pid !== undefined) this.options.registry?.remove(pid)
      this.live.delete(server)
      markExited()
      if (this.server === server) this.server = undefined
      const how = signal ? `signal ${signal}` : `exit code ${code}`
      if (!server.ready) {
        failStartup(new Error(`whisper-server exited while starting (${how}): ${output.slice(-3).join(' | ')}`))
        return
      }
      server.exitError = server.stopReason
        ? new Error('Transcription was interrupted because the transcriber was stopped')
        : new Error(`whisper-server stopped unexpectedly (${how})`)
      rejectLost(server.exitError)
      this.options.onStopped?.(server.stopReason ?? 'crashed')
    })

    // Loading a model can take up to the startup timeout; closing must not wait for it.
    let giveUp = (): void => {}
    const closedWhileStarting = new Promise<never>((_, reject) => {
      giveUp = () => reject(new Error('The transcriber was closed while whisper-server was starting'))
    })
    if (this.closing.signal.aborted) giveUp()
    this.closing.signal.addEventListener('abort', giveUp)

    const stopPolling = new AbortController()
    try {
      await Promise.race([
        waitUntilReady(url, STARTUP_TIMEOUT_MS, stopPolling.signal),
        startupFailed,
        closedWhileStarting
      ])
    } catch (error) {
      // Stop polling before the process goes, so no health check is left talking to it.
      stopPolling.abort()
      child.kill('SIGKILL')
      throw error
    } finally {
      stopPolling.abort()
      this.closing.signal.removeEventListener('abort', giveUp)
    }

    server.ready = true
    this.server = server
    this.options.onStarted?.(url)
    return server
  }

  private async stop(server: RunningServer, reason: TranscriberStopReason): Promise<void> {
    if (!server.stopReason) {
      server.stopReason = reason
      if (this.server === server) this.server = undefined
      server.process.kill('SIGTERM')
    }
    const forceKill = setTimeout(() => server.process.kill('SIGKILL'), STOP_GRACE_MS)
    await server.exited
    clearTimeout(forceKill)
  }
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.unref()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      const port = typeof address === 'object' && address ? address.port : 0
      probe.close(() => resolve(port))
    })
  })
}

async function waitUntilReady(url: string, timeoutMs: number, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline && !signal.aborted) {
    if (await isHealthy(url, signal)) return
    await delay(100)
  }
  throw new Error(`whisper-server did not become ready within ${timeoutMs} ms`)
}

/**
 * Whether whisper-server answers GET /health with 200. Uses `node:http` rather than fetch:
 * fetch (undici) can throw an uncaught EINVAL from `setTypeOfService` when the process it is
 * connecting to is killed at that moment, e.g. when the app quits while the server starts.
 */
function isHealthy(url: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const request = get(`${url}/health`, { signal, timeout: 1_000 }, (response) => {
      response.resume()
      resolve(response.statusCode === 200)
    })
    request.on('timeout', () => request.destroy())
    // Not listening yet, or polling stopped.
    request.on('error', () => resolve(false))
  })
}
