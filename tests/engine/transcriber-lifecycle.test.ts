import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import {
  fixturePath,
  missingModelMessage,
  startTestEngine,
  whisperModel,
  type TestEngine
} from '../support/engine'

const startedUrl = (event: EngineEvent): string => (event.type === 'transcriber-started' ? event.url : '')

async function isListening(url: string): Promise<boolean> {
  try {
    await fetch(`${url}/health`, { signal: AbortSignal.timeout(1_000) })
    return true
  } catch {
    return false
  }
}

describe.skipIf(!whisperModel)(`whisper-server sidecar lifecycle (${missingModelMessage})`, () => {
  let t: TestEngine
  afterEach(async () => {
    await t?.dispose()
  })

  test('is not running until there is something to transcribe', async () => {
    t = await startTestEngine()
    expect(t.events.filter((e) => e.type === 'transcriber-started')).toHaveLength(0)
  })

  test('starts once and is reused while several imports are being transcribed', async () => {
    t = await startTestEngine()

    const first = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    const second = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await Promise.all([t.waitForStage(first.id, 'ready'), t.waitForStage(second.id, 'ready')])

    expect(t.events.filter((e) => e.type === 'transcriber-started')).toHaveLength(1)
    expect(t.events.filter((e) => e.type === 'transcriber-stopped')).toHaveLength(0)
  })

  test('stops after the idle timeout and starts again when needed', async () => {
    t = await startTestEngine({ transcription: { idleTimeoutMs: 300 } })

    const first = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(first.id, 'ready')
    const url = startedUrl(await t.waitForEvent((e) => e.type === 'transcriber-started'))

    const stopped = await t.waitForEvent((e) => e.type === 'transcriber-stopped')
    expect(stopped).toEqual({ type: 'transcriber-stopped', reason: 'idle' })
    expect(await isListening(url)).toBe(false)

    const second = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(second.id, 'ready')
    expect(t.events.filter((e) => e.type === 'transcriber-started')).toHaveLength(2)
  })

  test('is stopped when the engine closes', async () => {
    t = await startTestEngine()
    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(meeting.id, 'ready')
    const url = startedUrl(await t.waitForEvent((e) => e.type === 'transcriber-started'))

    await t.engine.close()

    expect(t.events.at(-1)).toEqual({ type: 'transcriber-stopped', reason: 'closed' })
    expect(await isListening(url)).toBe(false)
  })
})
