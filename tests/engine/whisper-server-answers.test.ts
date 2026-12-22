import { afterEach, describe, expect, test } from 'vitest'
import type { Segment } from '../../src/engine'
import { fixturePath, type FakeSegment, type TestEngine } from '../support/engine'
import { startWithFakeWhisperServer as startEngine } from '../support/fake-whisper'
import { appendBothInFrames, appendInFrames, tone } from '../support/pcm'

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

/** Imports a file whose transcript is `segments` and returns its Final Transcript. */
async function importTranscribedAs(
  segments: FakeSegment[]
): Promise<Pick<Segment, 'startMs' | 'endMs' | 'text'>[]> {
  const engine = await startWithFakeWhisperServer({
    inference: { body: { language: 'portuguese', segments } }
  })
  const meeting = await engine.engine.importFile(fixturePath('planning-pt-br.m4a'))
  await engine.waitForStage(meeting.id, 'ready')
  return engine.engine
    .getMeeting(meeting.id)!
    .finalTranscript.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
}

// whisper-server sometimes ends a segment in the middle of a word: the next segment then
// starts without the space that begins every new word.
describe('words whisper-server splits across segments', () => {
  test('joins the rest of the word to the Segment it started in', async () => {
    expect(
      await importTranscribedAs([
        { start: 8.57, end: 13.65, text: ' Isso. O build leva 25 minutos, e o pipel' },
        { start: 13.65, end: 17.06, text: 'ino de C falha duas vezes por dia.' }
      ])
    ).toEqual([
      { startMs: 8570, endMs: 13650, text: 'Isso. O build leva 25 minutos, e o pipelino' },
      { startMs: 13650, endMs: 17060, text: 'de C falha duas vezes por dia.' }
    ])
  })

  test('absorbs a segment that only finishes a word, extending the Segment to its end', async () => {
    expect(
      await importTranscribedAs([
        { start: 27.54, end: 31.53, text: ' por 10 problemas de rede e deploy coorden' },
        { start: 31.53, end: 32.05, text: 'ado.' },
        { start: 32.05, end: 37.06, text: ' Eu concordo com o Zeca.' }
      ])
    ).toEqual([
      { startMs: 27540, endMs: 32050, text: 'por 10 problemas de rede e deploy coordenado.' },
      { startMs: 32050, endMs: 37060, text: 'Eu concordo com o Zeca.' }
    ])
  })

  test('keeps segments apart in scripts written without spaces between words', async () => {
    expect(
      await importTranscribedAs([
        { start: 0, end: 2, text: '大家好。' },
        { start: 2, end: 4, text: '今天讨论架构。' },
        { start: 4, end: 6, text: 'では、始めましょう。' }
      ])
    ).toEqual([
      { startMs: 0, endMs: 2000, text: '大家好。' },
      { startMs: 2000, endMs: 4000, text: '今天讨论架构。' },
      { startMs: 4000, endMs: 6000, text: 'では、始めましょう。' }
    ])
  })

  test('keeps apart a segment after full-width punctuation, even if it is in Latin letters', async () => {
    expect(
      await importTranscribedAs([
        { start: 0, end: 2, text: '大家好。' },
        { start: 2, end: 3, text: 'OK，' },
        { start: 3, end: 4, text: '开始。' }
      ])
    ).toEqual([
      { startMs: 0, endMs: 2000, text: '大家好。' },
      { startMs: 2000, endMs: 3000, text: 'OK，' },
      { startMs: 3000, endMs: 4000, text: '开始。' }
    ])
  })

  test('keeps apart a segment that opens with a bracket or a quote, which starts no word', async () => {
    expect(
      await importTranscribedAs([
        { start: 0, end: 2, text: ' Bom dia' },
        { start: 2, end: 3, text: '(risos)' },
        { start: 3, end: 4, text: '[Música]' },
        { start: 4, end: 6, text: '“Olá”, disse ela' },
        { start: 6, end: 8, text: '¿Qué tal?' }
      ])
    ).toEqual([
      { startMs: 0, endMs: 2000, text: 'Bom dia' },
      { startMs: 2000, endMs: 3000, text: '(risos)' },
      { startMs: 3000, endMs: 4000, text: '[Música]' },
      { startMs: 4000, endMs: 6000, text: '“Olá”, disse ela' },
      { startMs: 6000, endMs: 8000, text: '¿Qué tal?' }
    ])
  })

  test('joins punctuation and the rest of a hyphenated word, across several segments', async () => {
    expect(
      await importTranscribedAs([
        { start: 92.64, end: 96.46, text: ' Consegue trazer na próxima segunda-' },
        { start: 96.46, end: 97.18, text: 'feira?' },
        { start: 97.86, end: 101.23, text: ' Trago a lista com os testes fla' },
        { start: 101.23, end: 101.5, text: 'que' },
        { start: 101.5, end: 101.71, text: '.' }
      ])
    ).toEqual([
      { startMs: 92640, endMs: 97180, text: 'Consegue trazer na próxima segunda-feira?' },
      { startMs: 97860, endMs: 101710, text: 'Trago a lista com os testes flaque.' }
    ])
  })

  test('keeps a first segment that starts without a space, and one after a blank segment', async () => {
    expect(
      await importTranscribedAs([
        { start: 0, end: 1, text: 'Bom dia.' },
        { start: 1, end: 2, text: ' ' },
        { start: 2, end: 3, text: 'Vamos lá.' }
      ])
    ).toEqual([
      { startMs: 0, endMs: 1000, text: 'Bom dia.' },
      { startMs: 2000, endMs: 3000, text: 'Vamos lá.' }
    ])
  })
})

describe('a live Meeting whose Channel transcripts split words', () => {
  test("joins words within each Channel's transcript, never across Channels", async () => {
    t = await startEngine({
      inferenceByDurationMs: {
        // The microphone Channel records 3 s, the system audio 4 s.
        3_000: {
          body: {
            segments: [
              { start: 0.2, end: 1.0, text: ' O pipel' },
              { start: 1.0, end: 1.5, text: 'ine quebrou.' }
            ]
          }
        },
        4_000: {
          body: {
            segments: [
              { start: 1.6, end: 2.4, text: 'ine de novo?' },
              { start: 2.4, end: 3.5, text: ' Vou ver o deploy' }
            ]
          }
        }
      }
    })
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, { microphone: tone(3_000), system: tone(4_000) })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    expect(
      t.engine
        .getMeeting(meeting.id)
        ?.finalTranscript.map((s) => [s.startMs, s.endMs, s.speaker, s.text])
    ).toEqual([
      [200, 1_000, 'Me', 'O pipeline'],
      [1_000, 1_500, 'Me', 'quebrou.'],
      [1_600, 2_400, 'Others', 'ine de novo?'],
      [2_400, 3_500, 'Others', 'Vou ver o deploy']
    ])
  })
})
