import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  createCallWatcher,
  type AudioUse,
  type CallWatcher,
  type CallWatcherStatus
} from '../../src/recorder/call-watcher'

const FAKE = resolve('tests/support/fake-call-watcher.mjs')
const ZOOM = { bundleId: 'us.zoom.xos', name: 'zoom.us' }
const CHROME = { bundleId: 'com.google.Chrome', name: 'Google Chrome' }

let watcher: CallWatcher | undefined
let dir: string | undefined
afterEach(async () => {
  await watcher?.stop()
  watcher = undefined
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = undefined
})

/**
 * A helper executable that runs the fake with a control folder, and what the fake does:
 * `script` is read when it starts (see fake-call-watcher.mjs).
 */
async function fakeCallWatcher(script: object = {}) {
  dir = await mkdtemp(join(tmpdir(), 'meeting-copilot-call-watcher-'))
  const control = dir
  const helperPath = join(control, 'call-watcher')
  writeFileSync(helperPath, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "${control}" "$@"\n`)
  chmodSync(helperPath, 0o755)
  writeFileSync(join(control, 'script.json'), JSON.stringify(script))
  return {
    helperPath,
    /** The helper writes these lines to stdout, as Core Audio reports changes. */
    emit: (...lines: (object | string)[]) =>
      appendFileSync(
        join(control, 'emit.jsonl'),
        lines
          .map((line) => (typeof line === 'string' ? line : JSON.stringify(line)) + '\n')
          .join('')
      ),
    args: () =>
      JSON.parse(readFileSync(join(control, 'args.json'), 'utf8')) as {
        flags: string[]
        pid: number
      },
    sawStdinClose: () => existsSync(join(control, 'exited'))
  }
}

function start(helperPath: string | undefined, options: { killAfterMs?: number } = {}) {
  const uses: AudioUse[] = []
  const statuses: CallWatcherStatus[] = []
  watcher = createCallWatcher({
    helperPath,
    excludePid: 4242,
    excludeBundles: ['io.github.marcostulioo.meetingcopilot'],
    killAfterMs: options.killAfterMs,
    onAudio: (use) => uses.push(use),
    onStatus: (status) => statuses.push(status)
  })
  watcher.start()
  return { watcher, uses, statuses }
}

async function until(what: string, check: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('the call watcher', () => {
  test('starts the helper excluding the app, and reports who already uses audio once ready', async () => {
    const fake = await fakeCallWatcher({
      lines: [{ event: 'ready', input: [ZOOM], output: [ZOOM, CHROME] }]
    })
    const { watcher, uses, statuses } = start(fake.helperPath)
    expect(watcher.status).toEqual({ state: 'starting' })

    await until('ready', () => uses.length === 1)

    expect(fake.args().flags).toEqual([
      '--exclude-pid',
      '4242',
      '--exclude-bundle',
      'io.github.marcostulioo.meetingcopilot'
    ])
    expect(uses).toEqual([{ input: [ZOOM], output: [ZOOM, CHROME] }])
    expect(statuses).toEqual([{ state: 'starting' }, { state: 'running' }])
    expect(watcher.status).toEqual({ state: 'running' })
  })

  test('passes on every change the helper reports, skipping lines it cannot read', async () => {
    const fake = await fakeCallWatcher({ lines: [{ event: 'ready', input: [], output: [] }] })
    const { uses } = start(fake.helperPath)
    await until('ready', () => uses.length === 1)

    fake.emit(
      { event: 'audio', input: [ZOOM], output: [] },
      'not json',
      { event: 'something-new', input: [] },
      { event: 'audio', input: 'zoom', output: [] },
      // Entries that are not apps are left out; the rest of the line still counts.
      { event: 'audio', input: [CHROME, { bundleId: 7 }, null], output: [{ name: 'x' }] },
      { event: 'audio', input: [], output: [] }
    )
    await until('three changes', () => uses.length === 4)

    expect(uses.slice(1)).toEqual([
      { input: [ZOOM], output: [] },
      { input: [CHROME], output: [] },
      { input: [], output: [] }
    ])
  })

  test('a line split across reads still arrives whole', async () => {
    const fake = await fakeCallWatcher({ lines: [{ event: 'ready', input: [], output: [] }] })
    const { uses } = start(fake.helperPath)
    await until('ready', () => uses.length === 1)

    const line = JSON.stringify({ event: 'audio', input: [ZOOM], output: [] })
    // The fake only writes complete lines from its file; a long line still reaches the app in
    // pieces when it is bigger than one pipe read.
    const many = Array.from({ length: 2000 }, (_, i) => ({
      bundleId: `com.example.app${i}`,
      name: `App ${i}`
    }))
    fake.emit({ event: 'audio', input: many, output: [] }, line)
    await until('both changes', () => uses.length === 3)

    expect(uses[1].input).toHaveLength(2000)
    expect(uses[2]).toEqual({ input: [ZOOM], output: [] })
  })

  test('stops by closing the helper’s stdin, and it exits', async () => {
    const fake = await fakeCallWatcher({ lines: [{ event: 'ready', input: [], output: [] }] })
    const { watcher, uses, statuses } = start(fake.helperPath)
    await until('ready', () => uses.length === 1)
    const { pid } = fake.args()

    await watcher.stop()

    expect(fake.sawStdinClose()).toBe(true)
    expect(isAlive(pid)).toBe(false)
    expect(watcher.status).toEqual({ state: 'off' })
    expect(statuses.at(-1)).toEqual({ state: 'off' })
  })

  test('kills a helper that does not exit once its stdin is closed', async () => {
    const fake = await fakeCallWatcher({
      lines: [{ event: 'ready', input: [], output: [] }],
      ignoreEof: true
    })
    const { watcher, uses } = start(fake.helperPath, { killAfterMs: 100 })
    await until('ready', () => uses.length === 1)
    const { pid } = fake.args()

    await watcher.stop()

    expect(fake.sawStdinClose()).toBe(true)
    expect(isAlive(pid)).toBe(false)
    expect(watcher.status).toEqual({ state: 'off' })
  })

  test('starting twice runs one helper; stopping when off does nothing; it starts again after a stop', async () => {
    const fake = await fakeCallWatcher({ lines: [{ event: 'ready', input: [], output: [] }] })
    const { watcher, uses, statuses } = start(fake.helperPath)
    watcher.start()
    await until('ready', () => uses.length === 1)
    const first = fake.args().pid

    await watcher.stop()
    await watcher.stop()
    watcher.start()
    await until('ready again', () => uses.length === 2)

    expect(fake.args().pid).not.toBe(first)
    expect(statuses.map((s) => s.state)).toEqual([
      'starting',
      'running',
      'off',
      'starting',
      'running'
    ])
  })

  test('started again while it is still stopping, a new helper runs once the old one exits', async () => {
    const fake = await fakeCallWatcher({ lines: [{ event: 'ready', input: [], output: [] }] })
    const { watcher, uses } = start(fake.helperPath)
    await until('ready', () => uses.length === 1)
    const first = fake.args().pid

    const stopped = watcher.stop()
    watcher.start()
    await stopped
    await until('the new helper', () => uses.length === 2)

    expect(fake.args().pid).not.toBe(first)
    expect(isAlive(first)).toBe(false)
    expect(watcher.status).toEqual({ state: 'running' })
  })

  test('a stop after a start that was waiting for the old helper cancels it', async () => {
    const fake = await fakeCallWatcher({ lines: [{ event: 'ready', input: [], output: [] }] })
    const { watcher, uses } = start(fake.helperPath)
    await until('ready', () => uses.length === 1)

    const stopped = watcher.stop()
    watcher.start()
    await watcher.stop()
    await stopped

    expect(watcher.status).toEqual({ state: 'off' })
  })

  test('is unavailable when the helper was not built, saying how to build it', async () => {
    const { watcher, statuses } = start(undefined)

    expect(watcher.status).toEqual({
      state: 'unavailable',
      reason: expect.stringContaining('xcode-select --install')
    })
    expect(statuses).toEqual([watcher.status])
    await watcher.stop()
    expect(watcher.status.state).toBe('unavailable')
  })

  test('is unavailable when the helper file is missing', async () => {
    const { watcher } = start(join(tmpdir(), 'no-such-call-watcher'))

    expect(watcher.status).toMatchObject({
      state: 'unavailable',
      reason: expect.stringContaining('xcode-select --install')
    })
  })

  test('is unavailable with the helper’s reason when it cannot watch (e.g. an older macOS)', async () => {
    const fake = await fakeCallWatcher({
      lines: [{ event: 'error', message: 'macOS 14.4 or later needed' }],
      exitCode: 1
    })
    const { watcher } = start(fake.helperPath)

    await until('the helper to exit', () => watcher.status.state !== 'starting')

    expect(watcher.status).toEqual({
      state: 'unavailable',
      reason: 'macOS 14.4 or later needed'
    })
  })

  test('fails with the exit code and what it printed when the helper dies on its own', async () => {
    const fake = await fakeCallWatcher({
      lines: [{ event: 'ready', input: [ZOOM], output: [] }],
      stderr: 'Fatal error: something broke',
      exitCode: 3
    })
    const { watcher } = start(fake.helperPath)

    await until('the helper to exit', () => watcher.status.state === 'failed')

    expect(watcher.status).toEqual({
      state: 'failed',
      reason:
        'The call detector stopped unexpectedly (exit code 3: Fatal error: something broke). Turn it off and on again in Settings to restart it.'
    })
  })

  test('fails naming the signal when something else kills the helper', async () => {
    const fake = await fakeCallWatcher({ lines: [{ event: 'ready', input: [], output: [] }] })
    const { watcher, uses } = start(fake.helperPath)
    await until('ready', () => uses.length === 1)

    process.kill(fake.args().pid, 'SIGTERM')
    await until('the helper to die', () => watcher.status.state === 'failed')

    expect(watcher.status).toMatchObject({ reason: expect.stringContaining('(signal SIGTERM)') })
    // Turned off afterwards, it is simply off.
    await watcher.stop()
    expect(watcher.status).toEqual({ state: 'off' })
  })

  test('an error line without a message, after one that is not an object, still makes it unavailable', async () => {
    const fake = await fakeCallWatcher({ lines: ['null', { event: 'error' }], exitCode: 1 })
    const { watcher } = start(fake.helperPath)

    await until('the helper to exit', () => watcher.status.state !== 'starting')

    expect(watcher.status).toEqual({ state: 'unavailable', reason: 'unknown error' })
  })

  test('is unavailable when the helper cannot be run', async () => {
    const fake = await fakeCallWatcher()
    chmodSync(fake.helperPath, 0o644)
    const { watcher } = start(fake.helperPath)

    await until('the spawn to fail', () => watcher.status.state !== 'starting')

    expect(watcher.status).toMatchObject({
      state: 'unavailable',
      reason: expect.stringContaining("Couldn't start the call detector")
    })
  })
})
