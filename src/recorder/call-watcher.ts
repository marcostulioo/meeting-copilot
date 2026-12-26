import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { AudioApp, CallWatcherStatus } from '../shared/ipc'

export type { AudioApp, CallWatcherStatus } from '../shared/ipc'

/** Which apps are using the microphone (input) and the speakers (output) right now. */
export interface AudioUse {
  input: AudioApp[]
  output: AudioApp[]
}

export interface CallWatcherOptions {
  /** The compiled helper (native/call-watcher); undefined when this build has none. */
  helperPath: string | undefined
  /** The app's main pid: its processes (the capture's) are never reported. */
  excludePid: number
  /** Bundle id prefixes never reported, as a backup to the pid. */
  excludeBundles?: string[]
  /** How long a helper that ignores its closed stdin gets before it is killed. */
  killAfterMs?: number
  onAudio(use: AudioUse): void
  onStatus(status: CallWatcherStatus): void
}

export interface CallWatcher {
  readonly status: CallWatcherStatus
  /** Starts the helper unless it is running (or can't run). */
  start(): void
  /** Closes the helper's stdin, which makes it exit; kills it if it doesn't. */
  stop(): Promise<void>
}

const NOT_BUILT =
  "Call detection isn't part of this build: its helper is compiled with swiftc, which wasn't " +
  'found. Install the Command Line Tools (xcode-select --install) and build the app again.'

/**
 * Runs the call detection helper (native/call-watcher/main.swift) and reads what it reports:
 * one JSON object per line, `ready` once and `audio` on every change, each with the apps using
 * the microphone and the speakers. The helper is event-driven and exits when its stdin closes,
 * so it never outlives the app, even one that crashed.
 */
export function createCallWatcher({
  helperPath,
  excludePid,
  excludeBundles = [],
  killAfterMs = 2_000,
  onAudio,
  onStatus
}: CallWatcherOptions): CallWatcher {
  let status: CallWatcherStatus = { state: 'off' }
  let child: ChildProcess | undefined
  let exited: Promise<void> = Promise.resolve()
  /** Stops the running helper; set by `start`. */
  let stopHelper: (() => Promise<void>) | undefined
  /** The helper is being stopped; a `start` meanwhile starts a new one once it has exited. */
  let stopping = false
  let startAfterExit = false

  const setStatus = (next: CallWatcherStatus): void => {
    status = next
    onStatus(status)
  }

  function start(): void {
    if (child) {
      if (stopping) startAfterExit = true
      return
    }
    if (!helperPath || !existsSync(helperPath))
      return setStatus({ state: 'unavailable', reason: NOT_BUILT })

    const args = ['--exclude-pid', String(excludePid)]
    for (const prefix of excludeBundles) args.push('--exclude-bundle', prefix)
    const helper = spawn(helperPath, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    child = helper
    stopping = false
    let errorReason: string | undefined
    let stderr = ''
    let pending = ''

    setStatus({ state: 'starting' })
    // Writing to (or closing) the stdin of a helper that already died is no error worth raising.
    helper.stdin?.on('error', () => {})
    helper.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-2_000)
    })
    helper.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      pending += chunk
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) {
        const message = parseLine(line)
        if (!message) continue
        if (message.event === 'error') errorReason = message.message
        else {
          if (message.event === 'ready') setStatus({ state: 'running' })
          if (child === helper) onAudio(message.use)
        }
      }
    })

    exited = new Promise((resolve) => {
      let settled = false
      const settle = (next: CallWatcherStatus): void => {
        if (settled) return
        settled = true
        if (child === helper) child = undefined
        stopping = false
        setStatus(next)
        resolve()
        if (startAfterExit) {
          startAfterExit = false
          start()
        }
      }
      helper.on('error', (error) =>
        settle({
          state: 'unavailable',
          reason: `Couldn't start the call detector: ${error.message}`
        })
      )
      helper.on('exit', (code, signal) => {
        if (stopping) return settle({ state: 'off' })
        if (errorReason) return settle({ state: 'unavailable', reason: errorReason })
        const printed = stderr.trim().split('\n').at(-1)
        const how = code !== null ? `exit code ${code}` : `signal ${signal}`
        settle({
          state: 'failed',
          reason:
            `The call detector stopped unexpectedly (${how}${printed ? `: ${printed}` : ''}). ` +
            'Turn it off and on again in Settings to restart it.'
        })
      })
    })

    stopHelper = async () => {
      stopping = true
      helper.stdin?.end()
      const kill = setTimeout(() => helper.kill('SIGKILL'), killAfterMs)
      await exited
      clearTimeout(kill)
    }
  }

  return {
    get status() {
      return status
    },
    start,
    async stop() {
      startAfterExit = false
      if (child) await stopHelper?.()
      else if (status.state !== 'unavailable' && status.state !== 'off') setStatus({ state: 'off' })
    }
  }
}

type HelperMessage =
  { event: 'ready' | 'audio'; use: AudioUse } | { event: 'error'; message: string }

/** One line from the helper, or undefined for anything it doesn't understand. */
function parseLine(line: string): HelperMessage | undefined {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const { event, input, output, message } = value as Record<string, unknown>
  if (event === 'error')
    return { event, message: typeof message === 'string' ? message : 'unknown error' }
  if (event !== 'ready' && event !== 'audio') return undefined
  if (!Array.isArray(input) || !Array.isArray(output)) return undefined
  return { event, use: { input: apps(input), output: apps(output) } }
}

const apps = (values: unknown[]): AudioApp[] =>
  values.filter(isApp).map(({ bundleId, name }) => ({ bundleId, name }))

const isApp = (value: unknown): value is AudioApp =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as AudioApp).bundleId === 'string' &&
  typeof (value as AudioApp).name === 'string'
