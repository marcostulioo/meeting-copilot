import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  fixturePath,
  missingModelMessage,
  startTestEngine,
  whisperModel,
  type TestEngine
} from '../support/engine'

let t: TestEngine
afterEach(async () => {
  await t?.dispose()
})

describe('importing an audio file that cannot be transcribed', () => {
  test('rejects a file type it cannot import, without creating a Meeting', async () => {
    t = await startTestEngine()
    await expect(t.engine.importFile(fixturePath('../engine/import-failures.test.ts'))).rejects.toThrow(
      /Unsupported audio file/
    )
    expect(t.engine.listMeetings()).toEqual([])
  })

  test('rejects a file that does not exist, without creating a Meeting', async () => {
    t = await startTestEngine()
    await expect(t.engine.importFile(join(t.dataDir, 'gone.m4a'))).rejects.toThrow(
      /Audio file not found/
    )
    expect(t.engine.listMeetings()).toEqual([])
  })

  test('rejects imports once the engine is closed', async () => {
    t = await startTestEngine()
    await t.engine.close()

    await expect(t.engine.importFile(fixturePath('planning-pt-br.m4a'))).rejects.toThrow(
      /engine has been closed/
    )
  })

  test('fails the Meeting with a reason when the file cannot be decoded', async () => {
    t = await startTestEngine()
    const notAudio = join(t.dataDir, 'not-audio.wav')
    await writeFile(notAudio, 'this is not audio')

    const meeting = await t.engine.importFile(notAudio)
    const failed = await t.waitForStage(meeting.id, 'failed')

    expect(failed).toMatchObject({ reason: expect.stringMatching(/Could not decode/) })
    expect(t.engine.getMeeting(meeting.id)).toMatchObject({
      stage: 'failed',
      failureReason: expect.stringMatching(/Could not decode/)
    })
  })

  test('fails the Meeting with a reason when the Whisper model is missing', async () => {
    t = await startTestEngine({ transcription: { modelPath: join('/nonexistent', 'ggml-model.bin') } })

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    const failed = await t.waitForStage(meeting.id, 'failed')

    expect(failed).toMatchObject({ reason: expect.stringMatching(/model not found.*setup:models/) })
  })

  test('fails the Meeting with a reason when whisper-server is not installed', async () => {
    t = await startTestEngine({
      transcription: { modelPath: fixturePath('planning-pt-br.m4a'), whisperServerPath: '/nonexistent/whisper-server' }
    })

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    const failed = await t.waitForStage(meeting.id, 'failed')

    expect(failed).toMatchObject({ reason: expect.stringMatching(/brew install whisper\.cpp/) })
  })

  test('fails the Meeting with a reason when whisper-server cannot be run', async () => {
    // A file that exists but is not executable, e.g. a wrong WHISPER_SERVER_PATH.
    t = await startTestEngine({
      transcription: {
        modelPath: fixturePath('planning-pt-br.m4a'),
        whisperServerPath: fixturePath('planning-pt-br.m4a')
      }
    })

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    const failed = await t.waitForStage(meeting.id, 'failed')

    expect(failed).toMatchObject({ reason: expect.stringMatching(/EACCES/) })
  })

  test('fails the Meeting with a reason when the engine closes before the Final Transcript is done', async () => {
    t = await startTestEngine()

    const meeting = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.engine.close()

    const failed = await t.waitForStage(meeting.id, 'failed')
    expect(failed).toMatchObject({ reason: expect.stringMatching(/closed before the Final Transcript finished/) })
  })
})

describe.skipIf(!whisperModel)(`whisper-server crashing (${missingModelMessage})`, () => {
  test('fails the Meeting with a reason and the engine keeps working', async () => {
    t = await startTestEngine()
    // Kill the real whisper-server as soon as it is up, while it transcribes the import.
    t.engine.subscribe((event) => {
      if (event.type !== 'transcriber-started' || t.events.some((e) => e.type === 'transcriber-stopped')) return
      const port = new URL(event.url).port
      const pid = execFileSync('lsof', ['-ti', `tcp:${port}`, '-sTCP:LISTEN']).toString().trim()
      process.kill(Number(pid), 'SIGKILL')
    })

    const crashed = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    const failed = await t.waitForStage(crashed.id, 'failed')

    expect(failed).toMatchObject({ reason: expect.stringMatching(/whisper-server stopped unexpectedly/) })
    expect(t.events).toContainEqual({ type: 'transcriber-stopped', reason: 'crashed' })

    const next = await t.engine.importFile(fixturePath('planning-pt-br.m4a'))
    await t.waitForStage(next.id, 'ready')
    expect(t.engine.listMeetings().map((m) => [m.id, m.stage])).toEqual([
      [next.id, 'ready'],
      [crashed.id, 'failed']
    ])
  })
})
