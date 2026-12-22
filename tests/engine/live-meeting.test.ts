import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent } from '../../src/engine'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { startTestEngine, type TestEngine } from '../support/engine'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import {
  appendBothInFrames,
  appendInFrames,
  concat,
  decodeToPcm,
  tone,
  zeros
} from '../support/pcm'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

/**
 * The audio files on disk for a Meeting. Live audio lives in `<data folder>/audio/` as
 * `<meeting id>.<channel>.wav`: the format recovering interrupted Meetings relies on.
 */
async function audioFilesOf(t: TestEngine, meetingId: string): Promise<string[]> {
  const files = await readdir(join(t.dataDir, 'audio'))
  return files.filter((file) => file.startsWith(meetingId)).sort()
}

const stagesOf = (events: EngineEvent[], meetingId: string): string[] =>
  events.flatMap((e) =>
    e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
  )

describe('a live Meeting', () => {
  test('starts recording as a live Meeting', async () => {
    t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })

    const meeting = await t.engine.startMeeting()

    expect(meeting).toMatchObject({
      source: 'live',
      stage: 'recording',
      title: null,
      durationMs: null
    })
    expect(t.engine.listMeetings()).toEqual([meeting])
    expect(stagesOf(t.events, meeting.id)).toEqual(['recording'])
  })

  test('produces a Final Transcript labeled by Channel and merged in time order when stopped', async () => {
    t = await startWithFakeWhisperServer({
      inferenceByDurationMs: {
        // The microphone Channel records 3 s, the system audio 4 s.
        3_000: transcriptAnswer([
          { start: 0.5, end: 1.5, text: 'Bom dia, pessoal.' },
          { start: 2.0, end: 2.8, text: 'Pode começar.' }
        ]),
        4_000: transcriptAnswer([
          { start: 1.6, end: 1.9, text: 'Bom dia!' },
          { start: 3.0, end: 3.9, text: 'Vamos ao orçamento.' }
        ])
      }
    })

    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, { microphone: tone(3_000), system: tone(4_000) })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    expect(stagesOf(t.events, meeting.id)).toEqual([
      'recording',
      'transcribing',
      'summarizing',
      'ready'
    ])
    const detail = t.engine.getMeeting(meeting.id)
    expect(detail).toMatchObject({ source: 'live', durationMs: 4_000, title: 'Weekly sync' })
    expect(detail?.finalTranscript.map((s) => [s.startMs, s.channel, s.speaker, s.text])).toEqual([
      [500, 'microphone', 'Me', 'Bom dia, pessoal.'],
      [1_600, 'system', 'Others', 'Bom dia!'],
      [2_000, 'microphone', 'Me', 'Pode começar.'],
      [3_000, 'system', 'Others', 'Vamos ao orçamento.']
    ])
  })

  describe('audio on disk', () => {
    test('keeps each Channel in a WAV file that holds every frame appended so far, as a crash would leave it', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      const meeting = await t.engine.startMeeting()
      const microphone = concat(tone(1_000), zeros(500))
      const system = tone(2_000)

      appendBothInFrames(t.engine, meeting.id, { microphone, system })

      // Still recording: nothing was closed or finalized, yet any audio tool can read both files.
      expect(await audioFilesOf(t, meeting.id)).toEqual([
        `${meeting.id}.microphone.wav`,
        `${meeting.id}.system.wav`
      ])
      const audioDir = join(t.dataDir, 'audio')
      expect(await decodeToPcm(join(audioDir, `${meeting.id}.microphone.wav`))).toEqual(microphone)
      expect(await decodeToPcm(join(audioDir, `${meeting.id}.system.wav`))).toEqual(system)
    })

    test('is deleted once the Final Transcript is stored', async () => {
      t = await startWithFakeWhisperServer({
        inference: transcriptAnswer([{ start: 0, end: 1, text: 'Oi.' }])
      })
      const meeting = await t.engine.startMeeting()
      appendBothInFrames(t.engine, meeting.id, { microphone: tone(1_000), system: tone(1_000) })

      await t.engine.stopMeeting(meeting.id)
      await t.waitForStage(meeting.id, 'summarizing')

      expect(await audioFilesOf(t, meeting.id)).toEqual([])
      await t.waitForStage(meeting.id, 'ready')
      expect(t.engine.getMeeting(meeting.id)?.finalTranscript).toHaveLength(2)
    })

    test('is kept when the Final Transcript fails, and deleted with the Meeting', async () => {
      t = await startWithFakeWhisperServer({ inference: { status: 500, body: 'model crashed' } })
      const meeting = await t.engine.startMeeting()
      appendInFrames(t.engine, meeting.id, 'microphone', tone(1_000))

      await t.engine.stopMeeting(meeting.id)
      const failed = await t.waitForStage(meeting.id, 'failed')

      expect(failed).toMatchObject({ reason: expect.stringMatching(/HTTP 500/) })
      expect(await audioFilesOf(t, meeting.id)).toEqual([`${meeting.id}.microphone.wav`])

      await t.engine.deleteMeeting(meeting.id)
      expect(await audioFilesOf(t, meeting.id)).toEqual([])
    })
  })

  describe('Channel silent warning', () => {
    const silentWarnings = (events: EngineEvent[]): EngineEvent[] =>
      events.filter((e) => e.type === 'channel-silent')

    test('warns when a Channel delivers only zeros for 5 seconds', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      const meeting = await t.engine.startMeeting()

      appendBothInFrames(t.engine, meeting.id, { microphone: tone(4_900), system: zeros(4_900) })
      expect(silentWarnings(t.events)).toEqual([])

      appendBothInFrames(t.engine, meeting.id, { microphone: tone(100), system: zeros(100) })
      expect(silentWarnings(t.events)).toEqual([
        { type: 'channel-silent', meetingId: meeting.id, channel: 'system' }
      ])
    })

    test('warns once per silent stretch, and again after the Channel had sound in between', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      const meeting = await t.engine.startMeeting()

      // Zeros that end a frame with sound count towards the stretch.
      appendBothInFrames(t.engine, meeting.id, {
        microphone: concat(tone(50), zeros(12_000)),
        system: tone(12_050)
      })
      appendBothInFrames(t.engine, meeting.id, {
        microphone: concat(tone(1_000), zeros(5_000)),
        system: tone(6_000)
      })

      expect(silentWarnings(t.events)).toEqual([
        { type: 'channel-silent', meetingId: meeting.id, channel: 'microphone' },
        { type: 'channel-silent', meetingId: meeting.id, channel: 'microphone' }
      ])
    })

    test('warns when a Channel delivers no frames for 5 seconds while the other goes on', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      const meeting = await t.engine.startMeeting()

      // The system audio capture never started (e.g. an ended track).
      appendInFrames(t.engine, meeting.id, 'microphone', tone(4_900))
      expect(silentWarnings(t.events)).toEqual([])
      appendInFrames(t.engine, meeting.id, 'microphone', tone(1_000))
      expect(silentWarnings(t.events)).toEqual([
        { type: 'channel-silent', meetingId: meeting.id, channel: 'system' }
      ])

      // It recovers, then stops delivering again.
      appendInFrames(t.engine, meeting.id, 'system', tone(100))
      appendInFrames(t.engine, meeting.id, 'microphone', tone(5_100))
      expect(silentWarnings(t.events)).toHaveLength(2)
    })

    test('does not warn for a quiet Channel that is not all zeros', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      const meeting = await t.engine.startMeeting()
      // Near-silence with a faint sample every second, as a real microphone's noise floor.
      const quiet = zeros(10_000)
      for (let i = 0; i < quiet.length; i += 16_000) quiet[i] = 1

      appendBothInFrames(t.engine, meeting.id, { microphone: quiet, system: quiet })

      expect(silentWarnings(t.events)).toEqual([])
    })

    test('a Channel of only zeros is not transcribed, so Whisper cannot invent speech from silence', async () => {
      t = await startWithFakeWhisperServer({
        inferenceByDurationMs: {
          2_000: transcriptAnswer([{ start: 0.2, end: 1.5, text: 'Alguém me ouve?' }]),
          // What Whisper may hallucinate over digital silence.
          3_000: transcriptAnswer([{ start: 0, end: 3, text: 'Obrigado por assistir.' }])
        }
      })
      const meeting = await t.engine.startMeeting()
      appendBothInFrames(t.engine, meeting.id, { microphone: tone(2_000), system: zeros(3_000) })

      await t.engine.stopMeeting(meeting.id)
      await t.waitForStage(meeting.id, 'ready')

      const detail = t.engine.getMeeting(meeting.id)
      expect(detail?.durationMs).toBe(3_000)
      expect(detail?.finalTranscript.map((s) => [s.speaker, s.text])).toEqual([
        ['Me', 'Alguém me ouve?']
      ])
    })
  })

  test('places a Channel whose first frame arrives late on the Meeting timeline', async () => {
    t = await startWithFakeWhisperServer({
      inferenceByDurationMs: {
        2_000: transcriptAnswer([{ start: 0.2, end: 1.0, text: 'Começamos?' }]),
        // The system audio starts 1.5 s into the Meeting: its file starts with 1.5 s of
        // silence, so its 1 s of audio ends at 2.5 s and its speech keeps its real time.
        2_500: transcriptAnswer([{ start: 1.6, end: 2.4, text: 'Sim!' }])
      }
    })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', tone(1_500))
    appendInFrames(t.engine, meeting.id, 'system', tone(1_000))
    appendInFrames(t.engine, meeting.id, 'microphone', tone(500))

    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    const detail = t.engine.getMeeting(meeting.id)
    expect(detail?.durationMs).toBe(2_500)
    expect(detail?.finalTranscript.map((s) => [s.startMs, s.speaker, s.text])).toEqual([
      [200, 'Me', 'Começamos?'],
      [1_600, 'Others', 'Sim!']
    ])
  })

  test('with no audio at all reaches ready with an empty Final Transcript and no Summary', async () => {
    t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
    const meeting = await t.engine.startMeeting()

    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    expect(stagesOf(t.events, meeting.id)).toEqual(['recording', 'transcribing', 'ready'])
    expect(t.engine.getMeeting(meeting.id)).toMatchObject({
      durationMs: 0,
      finalTranscript: [],
      summary: null
    })
  })

  describe('commands that do not fit the Meeting', () => {
    test('refuses a second live Meeting while one is recording, and allows one after stopping', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      const first = await t.engine.startMeeting()

      await expect(t.engine.startMeeting()).rejects.toThrow(/already being recorded/)

      await t.engine.stopMeeting(first.id)
      const second = await t.engine.startMeeting()
      expect(second.id).not.toBe(first.id)
    })

    test('refuses audio and stop for a Meeting that is not recording', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      const meeting = await t.engine.startMeeting()
      await t.engine.stopMeeting(meeting.id)

      expect(() => t!.engine.appendAudio(meeting.id, 'microphone', tone(100))).toThrow(
        /No Meeting is recording/
      )
      expect(() => t!.engine.appendAudio('unknown', 'system', tone(100))).toThrow(
        /No Meeting is recording/
      )
      await expect(t.engine.stopMeeting(meeting.id)).rejects.toThrow(/No Meeting is recording/)
    })

    test('refuses live commands once the engine is closed', async () => {
      t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
      await t.engine.close()

      await expect(t.engine.startMeeting()).rejects.toThrow(/engine has been closed/)
      expect(() => t!.engine.appendAudio('any', 'microphone', tone(100))).toThrow(
        /engine has been closed/
      )
      await expect(t.engine.stopMeeting('any')).rejects.toThrow(/engine has been closed/)
    })
  })

  test('deleted while recording stops recording and removes its audio', async () => {
    t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
    const meeting = await t.engine.startMeeting()
    appendInFrames(t.engine, meeting.id, 'microphone', tone(1_000))

    await t.engine.deleteMeeting(meeting.id)

    expect(t.engine.listMeetings()).toEqual([])
    expect(await audioFilesOf(t, meeting.id)).toEqual([])
    expect(() => t!.engine.appendAudio(meeting.id, 'microphone', tone(100))).toThrow(
      /No Meeting is recording/
    )
    // The recording slot is free again.
    await expect(t.engine.startMeeting()).resolves.toMatchObject({ stage: 'recording' })
  })

  test('still recording when the engine closes keeps its audio and is interrupted for the next engine', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'meeting-copilot-test-'))
    try {
      const before = await startTestEngine({ dataDir })
      const meeting = await before.engine.startMeeting()
      const audio = tone(1_500)
      appendInFrames(before.engine, meeting.id, 'system', audio)
      await before.dispose()

      t = await startTestEngine({ dataDir })
      expect(t.engine.getMeeting(meeting.id)).toMatchObject({
        source: 'live',
        stage: 'interrupted',
        durationMs: 1_500
      })
      expect(await audioFilesOf(t, meeting.id)).toEqual([`${meeting.id}.system.wav`])
      expect(await decodeToPcm(join(dataDir, 'audio', `${meeting.id}.system.wav`))).toEqual(audio)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  describe('while its Final Transcript is being produced', () => {
    const slowTranscript = {
      ...transcriptAnswer([{ start: 0, end: 1, text: 'Oi.' }]),
      delayMs: 500
    }

    test('deleting it drops the Meeting quietly, with its audio, once its transcription ends', async () => {
      t = await startWithFakeWhisperServer({ inference: slowTranscript })
      const deleted = await t.engine.startMeeting()
      appendInFrames(t.engine, deleted.id, 'microphone', tone(1_000))
      await t.engine.stopMeeting(deleted.id)

      await t.engine.deleteMeeting(deleted.id)
      // A later Meeting's transcription is answered after the deleted one's.
      const next = await t.engine.startMeeting()
      appendInFrames(t.engine, next.id, 'microphone', tone(1_000))
      await t.engine.stopMeeting(next.id)
      await t.waitForStage(next.id, 'ready')

      expect(stagesOf(t.events, deleted.id)).toEqual(['recording', 'transcribing'])
      expect(t.engine.listMeetings().map((m) => m.id)).toEqual([next.id])
      expect(await audioFilesOf(t, deleted.id)).toEqual([])
    })

    test('closing the engine interrupts it, keeping its audio to be finished later', async () => {
      t = await startWithFakeWhisperServer({ inference: slowTranscript })
      const meeting = await t.engine.startMeeting()
      appendInFrames(t.engine, meeting.id, 'microphone', tone(1_000))
      await t.engine.stopMeeting(meeting.id)

      await t.engine.close()

      expect(await t.waitForStage(meeting.id, 'interrupted')).toMatchObject({
        reason: 'Meeting Copilot was closed before the Final Transcript finished'
      })
      expect(await audioFilesOf(t, meeting.id)).toEqual([`${meeting.id}.microphone.wav`])
    })
  })
})
