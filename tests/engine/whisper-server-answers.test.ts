import { afterEach, describe, expect, test } from 'vitest'
import { fixturePath, type TestEngine } from '../support/engine'
import { startWithFakeWhisperServer as startEngine } from '../support/fake-whisper'
import { appendInFrames, tone } from '../support/pcm'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

/** Starts an engine whose whisper-server behaves as `behavior` says. */
async function startWithFakeWhisperServer(
  behavior: Parameters<typeof startEngine>[0]
): Promise<TestEngine> {
  t = await startEngine(behavior)
  return t
}

async function importAndWaitForFailure(engine: TestEngine): Promise<string | undefined> {
  const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  const failed = await engine.waitForStage(meeting.id, 'failed')
  return failed.type === 'meeting-stage-changed' ? failed.reason : undefined
}

describe('whisper-server answers the engine cannot use', () => {
  test('fails the Meeting with the error whisper-server reports', async () => {
    const engine = await startWithFakeWhisperServer({
      inference: { body: { error: 'failed to read audio' } }
    })

    expect(await importAndWaitForFailure(engine)).toBe(
      'whisper-server could not transcribe: failed to read audio'
    )
  })

  test('fails the Meeting when whisper-server answers with an HTTP error', async () => {
    const engine = await startWithFakeWhisperServer({
      inference: { status: 500, body: 'model crashed' }
    })

    expect(await importAndWaitForFailure(engine)).toBe(
      'whisper-server answered HTTP 500: model crashed'
    )
  })

  test('fails the Meeting when whisper-server answers with something that is not JSON', async () => {
    const engine = await startWithFakeWhisperServer({ inference: { body: '<html>oops</html>' } })

    expect(await importAndWaitForFailure(engine)).toBe(
      'whisper-server returned invalid JSON: <html>oops</html>'
    )
  })

  test("fails the Meeting with whisper-server's last output when it exits while starting", async () => {
    const engine = await startWithFakeWhisperServer({
      exitOnStart: { code: 3, output: 'error: failed to load model' }
    })

    expect(await importAndWaitForFailure(engine)).toBe(
      'whisper-server exited while starting (exit code 3): error: failed to load model'
    )
  })
})

describe('whisper-server answers with little or blank text', () => {
  test('keeps only Segments with text, with times in milliseconds', async () => {
    const engine = await startWithFakeWhisperServer({
      inference: {
        body: {
          language: 'portuguese',
          segments: [
            { start: 0, end: 1.2344, text: '  Bom dia.  ' },
            { start: 1.2344, end: 2, text: '   ' },
            { start: 2, end: 3.5, text: 'Vamos começar.' }
          ]
        }
      }
    })

    const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await engine.waitForStage(meeting.id, 'ready')

    const detail = engine.engine.getMeeting(meeting.id)
    expect(detail?.mainLanguage).toBe('portuguese')
    expect(
      detail?.finalTranscript.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
    ).toEqual([
      { startMs: 0, endMs: 1234, text: 'Bom dia.' },
      { startMs: 2000, endMs: 3500, text: 'Vamos começar.' }
    ])
  })

  test('makes the Meeting ready with an empty Final Transcript when no speech was found', async () => {
    const engine = await startWithFakeWhisperServer({ inference: { body: {} } })

    const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await engine.waitForStage(meeting.id, 'ready')

    expect(engine.engine.getMeeting(meeting.id)).toMatchObject({
      mainLanguage: null,
      finalTranscript: []
    })
  })
})

describe('closing the engine while whisper-server is starting', () => {
  test('returns promptly instead of waiting for the startup timeout, and interrupts the Meeting', async () => {
    const engine = await startWithFakeWhisperServer({ neverReady: true })
    const meeting = await engine.engine.startMeeting()
    appendInFrames(engine.engine, meeting.id, 'microphone', tone(1_000))
    await engine.engine.stopMeeting(meeting.id)
    // Long enough for whisper-server to be spawned and polled a few times.
    await new Promise((resolve) => setTimeout(resolve, 500))

    const closing = Date.now()
    await engine.engine.close()

    expect(Date.now() - closing).toBeLessThan(2_000)
    expect(await engine.waitForStage(meeting.id, 'interrupted')).toMatchObject({
      reason: 'Meeting Copilot was closed before the Final Transcript finished'
    })
  })
})
