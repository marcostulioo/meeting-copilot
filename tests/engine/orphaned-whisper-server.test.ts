import { spawn } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import { ServerRegistry } from '../../src/engine/server-registry'
import { fakeWhisperServer } from '../support/engine'
import {
  startWithFakeWhisperServer,
  transcriptAnswer,
  type FakeWhisperTestEngine
} from '../support/fake-whisper'

const speech = transcriptAnswer([{ start: 0, end: 2, text: 'Bom dia.' }])
const startedUrl = (event: EngineEvent): string =>
  event.type === 'transcriber-started' ? event.url : ''

async function isListening(url: string): Promise<boolean> {
  try {
    await fetch(`${url}/health`, { signal: AbortSignal.timeout(1_000) })
    return true
  } catch {
    return false
  }
}

async function eventually(check: () => Promise<boolean>, timeoutMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return check()
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Starts the fake whisper-server the way an app that is then force-quit leaves it: its parent
 * (a shell standing in for the app) exits at once, so macOS gives it to launchd. Records it as
 * the engine on `dataDir` records the servers it starts.
 */
async function leaveOrphanedServer(dataDir: string): Promise<{ pid: number; url: string }> {
  const modelPath = join(dataDir, 'fake-model-orphan.json')
  await writeFile(modelPath, JSON.stringify({ inference: speech }))
  const port = await freePort()
  const shell = spawn('/bin/sh', [
    '-c',
    `"$0" --model "$1" --host 127.0.0.1 --port "$2" >/dev/null 2>&1 & echo $!`,
    fakeWhisperServer,
    modelPath,
    String(port)
  ])
  let output = ''
  shell.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
  await new Promise((resolve) => shell.once('exit', resolve))
  const pid = Number(output.trim())
  new ServerRegistry(join(dataDir, 'whisper-servers')).add({
    pid,
    serverPath: fakeWhisperServer,
    port
  })
  const url = `http://127.0.0.1:${port}`
  await eventually(() => isListening(url))
  return { pid, url }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}

describe('a whisper-server left running by an app that did not quit cleanly', () => {
  const engines: FakeWhisperTestEngine[] = []
  const strays: number[] = []
  afterEach(async () => {
    // The engine that reused the data folder goes first: the one that made it removes it.
    for (const t of engines.reverse()) await t.dispose()
    engines.length = 0
    for (const pid of strays.splice(0)) if (isAlive(pid)) process.kill(pid, 'SIGKILL')
  })

  test('is stopped when the app starts again', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    const orphan = await leaveOrphanedServer(dataDir)
    strays.push(orphan.pid)
    expect(await isListening(orphan.url)).toBe(true)

    engines.push(await startWithFakeWhisperServer({ inference: speech }, { dataDir }))

    expect(await eventually(async () => !(await isListening(orphan.url)))).toBe(true)
    await rm(dataDir, { recursive: true, force: true })
  })

  test('is not mistaken for one its app is still running', async () => {
    const running = await startWithFakeWhisperServer({ inference: speech })
    engines.push(running)
    await running.engine.startMeeting()
    const url = startedUrl(await running.waitForEvent((e) => e.type === 'transcriber-started'))

    engines.push(
      await startWithFakeWhisperServer({ inference: speech }, { dataDir: running.dataDir })
    )

    expect(await isListening(url)).toBe(true)
    await running.engine.close()
    expect(await isListening(url)).toBe(false)
  })
})

describe('the record of whisper-servers the app started', () => {
  let dir: string | undefined
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
    dir = undefined
  })

  test('never stops a process that took a recorded whisper-server’s process ID', async () => {
    dir = await mkdtemp(join(tmpdir(), 'meeting-copilot-registry-'))
    const other = spawn('sleep', ['30'], { stdio: 'ignore' })
    try {
      new ServerRegistry(dir).add({
        pid: other.pid!,
        serverPath: '/opt/homebrew/bin/whisper-server',
        port: 50123
      })

      new ServerRegistry(dir).stopOrphans()

      expect(isAlive(other.pid!)).toBe(true)
      expect(new ServerRegistry(dir).recorded()).toEqual([])
    } finally {
      other.kill('SIGKILL')
    }
  })

  test('forgets a recorded whisper-server that already exited', async () => {
    dir = await mkdtemp(join(tmpdir(), 'meeting-copilot-registry-'))
    const gone = spawn('true', { stdio: 'ignore' })
    await new Promise((resolve) => gone.once('exit', resolve))
    new ServerRegistry(dir).add({ pid: gone.pid!, serverPath: 'whisper-server', port: 50124 })

    new ServerRegistry(dir).stopOrphans()

    expect(new ServerRegistry(dir).recorded()).toEqual([])
  })

  test('forgets a record it cannot read, e.g. one cut short by a crash', async () => {
    dir = await mkdtemp(join(tmpdir(), 'meeting-copilot-registry-'))
    await writeFile(join(dir, '4243.json'), '{"pid": 42')

    expect(new ServerRegistry(dir).recorded()).toEqual([])
    expect(await readdir(dir)).toEqual([])
  })

  test('remembers a whisper-server until it is removed', async () => {
    dir = await mkdtemp(join(tmpdir(), 'meeting-copilot-registry-'))
    const registry = new ServerRegistry(dir)
    registry.add({ pid: 4242, serverPath: 'whisper-server', port: 50125 })
    expect(registry.recorded()).toEqual([{ pid: 4242, serverPath: 'whisper-server', port: 50125 }])

    registry.remove(4242)
    registry.remove(4242)

    expect(registry.recorded()).toEqual([])
  })
})
