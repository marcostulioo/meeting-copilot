import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, MeetingDetail } from '../../src/engine'
import {
  diarizationModels,
  fixturePath,
  missingDiarizationModelsMessage,
  startTestEngine,
  whisperModel,
  type FakeDiarization,
  type TestEngine
} from '../support/engine'
import { chatCompletion, emptySummary } from '../support/fake-llm-server'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { appendBothInFrames, concat, decodeToPcm, tone, zeros } from '../support/pcm'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

const stagesOf = (events: EngineEvent[], meetingId: string): string[] =>
  events.flatMap((e) =>
    e.type === 'meeting-stage-changed' && e.meetingId === meetingId ? [e.stage] : []
  )

async function audioFilesOf(t: TestEngine, meetingId: string): Promise<string[]> {
  const files = await readdir(join(t.dataDir, 'audio'))
  return files.filter((file) => file.startsWith(meetingId)).sort()
}

const turn = (startS: number, endS: number, speaker: number) => ({
  startMs: startS * 1000,
  endMs: endS * 1000,
  speaker
})

// The microphone records 3 s and the system audio 8 s, so the fake whisper-server (which answers
// by the uploaded audio's duration) tells the Channels apart.
const MICROPHONE_MS = 3_000
const SYSTEM_MS = 8_000
const twoChannels = {
  inferenceByDurationMs: {
    [MICROPHONE_MS]: transcriptAnswer([{ start: 0.5, end: 1.5, text: 'Bom dia.' }]),
    [SYSTEM_MS]: transcriptAnswer([
      { start: 0, end: 2, text: 'Oi, tudo bem?' },
      { start: 2, end: 4, text: 'Tudo ótimo.' },
      { start: 4, end: 6, text: 'Vamos começar.' },
      { start: 6, end: 8, text: 'Pode ser.' }
    ])
  }
}

/** Records a live Meeting with speech on both Channels, stops it and waits until it is ready. */
async function recordLiveMeeting(
  diarization: FakeDiarization,
  overrides: Parameters<typeof startWithFakeWhisperServer>[1] = {}
): Promise<MeetingDetail> {
  t = await startWithFakeWhisperServer(twoChannels, { fakeDiarization: diarization, ...overrides })
  const meeting = await t.engine.startMeeting()
  appendBothInFrames(t.engine, meeting.id, {
    microphone: tone(MICROPHONE_MS),
    system: tone(SYSTEM_MS)
  })
  await t.engine.stopMeeting(meeting.id)
  await t.waitForStage(meeting.id, 'ready')
  return t.engine.getMeeting(meeting.id)!
}

const spokenBy = (meeting: MeetingDetail): [string, string | null][] =>
  meeting.finalTranscript.map((s) => [s.text, s.speaker])

describe('telling the other side of a live Meeting apart', () => {
  test('labels the system audio by voice, in order of appearance, and leaves "Me" alone', async () => {
    const meeting = await recordLiveMeeting({
      turns: [
        turn(0, 2, 5),
        turn(2, 4, 3),
        turn(4, 6, 5),
        // Separation also hears the microphone's voice leaking into the system audio here, but
        // "Me" is known from its Channel and never relabeled.
        turn(0.5, 1.5, 9)
        // 6–8 s: nobody, so that Segment stays "Others".
      ]
    })

    expect(stagesOf(t!.events, meeting.id)).toEqual([
      'recording',
      'transcribing',
      'separating-speakers',
      'summarizing',
      'ready'
    ])
    expect(spokenBy(meeting)).toEqual([
      ['Oi, tudo bem?', 'Speaker 1'],
      ['Bom dia.', 'Me'],
      ['Tudo ótimo.', 'Speaker 2'],
      ['Vamos começar.', 'Speaker 1'],
      ['Pode ser.', 'Others']
    ])
  })
})

describe('when the voices on the system audio cannot be told apart', () => {
  const fallbacks: [string, FakeDiarization, Parameters<typeof startWithFakeWhisperServer>[1]][] = [
    ['separation fails', { fail: 'Could not load the model' }, {}],
    ['the separation process crashes', { exit: 3 }, {}],
    ['separation exceeds its time budget', { hang: true }, { diarization: { timeBudgetMs: 300 } }],
    [
      'the models are missing',
      { turns: [turn(0, 8, 1)] },
      {
        diarization: {
          segmentationModelPath: '/nowhere/segmentation.onnx',
          embeddingModelPath: '/nowhere/embedding.onnx'
        }
      }
    ]
  ]

  test.each(fallbacks)(
    'labels them all "Others", keeps "Me" and still summarizes the Meeting when %s',
    async (_, diarization, overrides) => {
      const meeting = await recordLiveMeeting(diarization, overrides)

      expect(stagesOf(t!.events, meeting.id)).toEqual([
        'recording',
        'transcribing',
        'separating-speakers',
        'summarizing',
        'ready'
      ])
      expect(spokenBy(meeting)).toEqual([
        ['Oi, tudo bem?', 'Others'],
        ['Bom dia.', 'Me'],
        ['Tudo ótimo.', 'Others'],
        ['Vamos começar.', 'Others'],
        ['Pode ser.', 'Others']
      ])
      expect(meeting.summary).not.toBeNull()
    }
  )

  test('a Segment no voice covers reliably stays "Others" while the rest get their Speaker', async () => {
    const meeting = await recordLiveMeeting({
      // 0.5 s of a 2 s Segment is under the 30% a label needs.
      turns: [turn(0, 2, 4), turn(2, 2.5, 6), turn(4, 6, 4), turn(6, 8, 6)]
    })

    expect(spokenBy(meeting)).toEqual([
      ['Oi, tudo bem?', 'Speaker 1'],
      ['Bom dia.', 'Me'],
      ['Tudo ótimo.', 'Others'],
      ['Vamos começar.', 'Speaker 1'],
      ['Pode ser.', 'Speaker 2']
    ])
  })
})

describe('nothing to tell apart', () => {
  test('when only the microphone spoke, the Meeting skips separation', async () => {
    t = await startWithFakeWhisperServer(twoChannels, {
      fakeDiarization: { turns: [turn(0, 3, 1)] }
    })
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, {
      microphone: tone(MICROPHONE_MS),
      system: zeros(SYSTEM_MS)
    })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'ready')

    expect(stagesOf(t.events, meeting.id)).not.toContain('separating-speakers')
    expect(spokenBy(t.engine.getMeeting(meeting.id)!)).toEqual([['Bom dia.', 'Me']])
    expect(await t.fakeDiarizationPid()).toBeUndefined()
  })
})

describe('the audio of a live Meeting', () => {
  test('stays on disk while its voices are told apart and is deleted before the Summary', async () => {
    t = await startWithFakeWhisperServer(twoChannels, {
      fakeDiarization: { hang: true },
      diarization: { timeBudgetMs: 1_000 }
    })
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, {
      microphone: tone(MICROPHONE_MS),
      system: tone(SYSTEM_MS)
    })
    await t.engine.stopMeeting(meeting.id)

    await t.waitForStage(meeting.id, 'separating-speakers')
    expect(await audioFilesOf(t, meeting.id)).toEqual([
      `${meeting.id}.microphone.wav`,
      `${meeting.id}.system.wav`
    ])
    await t.waitForStage(meeting.id, 'summarizing')
    expect(await audioFilesOf(t, meeting.id)).toEqual([])
  })
})

describe('renaming the Speakers of a live Meeting', () => {
  // Segments 1 and 3 by one voice, 2 by another, 4 by nobody known ("Others").
  const twoVoicesAndOthers: FakeDiarization = {
    turns: [turn(0, 2, 5), turn(2, 4, 8), turn(4, 6, 5)]
  }

  test('lists the voices told apart and "Others", in order of appearance, but never "Me"', async () => {
    const meeting = await recordLiveMeeting(twoVoicesAndOthers)

    expect(meeting.speakers).toEqual([
      { label: 'Speaker 1', name: 'Speaker 1' },
      { label: 'Speaker 2', name: 'Speaker 2' },
      { label: 'Others', name: 'Others' }
    ])
    expect(() => t!.engine.renameSpeaker(meeting.id, 'Me', 'Marcos')).toThrow(
      'This Meeting has no "Me"'
    )
  })

  test('shows the names in the transcript, keeping "Me" as it is', async () => {
    const meeting = await recordLiveMeeting(twoVoicesAndOthers)

    t!.engine.renameSpeaker(meeting.id, 'Speaker 2', 'Ana')
    // e.g. a one-on-one call: whoever "Others" is, the User knows.
    t!.engine.renameSpeaker(meeting.id, 'Others', 'Bruno')

    expect(spokenBy(t!.engine.getMeeting(meeting.id)!)).toEqual([
      ['Oi, tudo bem?', 'Speaker 1'],
      ['Bom dia.', 'Me'],
      ['Tudo ótimo.', 'Ana'],
      ['Vamos começar.', 'Speaker 1'],
      ['Pode ser.', 'Bruno']
    ])
  })
})

/** Whether a process with this ID is still running. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Starts recording, stops and waits until the voices on the system audio are being told apart. */
async function stopWhileSeparating(engine: TestEngine): Promise<{ id: string; pid: number }> {
  const meeting = await engine.engine.startMeeting()
  appendBothInFrames(engine.engine, meeting.id, {
    microphone: tone(MICROPHONE_MS),
    system: tone(SYSTEM_MS)
  })
  await engine.engine.stopMeeting(meeting.id)
  await engine.waitForStage(meeting.id, 'separating-speakers')
  await expect.poll(() => engine.fakeDiarizationPid()).toBeDefined()
  return { id: meeting.id, pid: (await engine.fakeDiarizationPid())! }
}

describe('stopping the separation of a live Meeting', () => {
  test('deleting the Meeting kills the separation process and removes its audio; it is never summarized', async () => {
    t = await startWithFakeWhisperServer(twoChannels, { fakeDiarization: { hang: true } })
    const meeting = await stopWhileSeparating(t)

    await t.engine.deleteMeeting(meeting.id)

    await expect.poll(() => isRunning(meeting.pid)).toBe(false)
    expect(t.engine.getMeeting(meeting.id)).toBeUndefined()
    expect(await audioFilesOf(t, meeting.id)).toEqual([])
    expect(t.llm.requests).toHaveLength(0)
  })

  test('closing the engine kills the separation process and leaves the Meeting interrupted, with its audio', async () => {
    t = await startWithFakeWhisperServer(twoChannels, { fakeDiarization: { hang: true } })
    const meeting = await stopWhileSeparating(t)

    await t.engine.close()

    await expect.poll(() => isRunning(meeting.pid)).toBe(false)
    expect(await t.waitForStage(meeting.id, 'interrupted')).toMatchObject({
      reason: 'Meeting Copilot was closed before its Speakers were told apart'
    })
    // Kept for finishing the separation at the next launch.
    expect(await audioFilesOf(t, meeting.id)).toEqual([
      `${meeting.id}.microphone.wav`,
      `${meeting.id}.system.wav`
    ])
    expect(t.llm.requests).toHaveLength(0)
  })
})

describe('a live Meeting recovered after Meeting Copilot quit', () => {
  test('finished from its saved audio, has its system audio told apart like a stopped one', async () => {
    // Quits while recording: the audio stays on disk and the Meeting is found interrupted.
    t = await startWithFakeWhisperServer(twoChannels)
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, {
      microphone: tone(MICROPHONE_MS),
      system: tone(SYSTEM_MS)
    })

    const next = await startWithFakeWhisperServer(twoChannels, {
      dataDir: t.dataDir,
      fakeDiarization: { turns: [turn(0, 2, 5), turn(2, 4, 3), turn(4, 8, 5)] }
    })
    try {
      await next.engine.finishMeeting(meeting.id)
      await next.waitForStage(meeting.id, 'ready')

      expect(stagesOf(next.events, meeting.id)).toEqual([
        'transcribing',
        'separating-speakers',
        'summarizing',
        'ready'
      ])
      expect(spokenBy(next.engine.getMeeting(meeting.id)!).map(([, speaker]) => speaker)).toEqual([
        'Speaker 1',
        'Me',
        'Speaker 2',
        'Speaker 1',
        'Speaker 1'
      ])
      expect(await audioFilesOf(next, meeting.id)).toEqual([])
    } finally {
      await next.dispose()
    }
  })

  test('quit while telling voices apart, is interrupted and finished by separating them, without transcribing again', async () => {
    t = await startWithFakeWhisperServer(twoChannels, { fakeDiarization: { hang: true } })
    const meeting = await stopWhileSeparating(t)

    // The next launch, while the first engine never got to finish (as after a crash). Its
    // whisper-server would transcribe differently, so a second transcription would show.
    const next = await startWithFakeWhisperServer(
      { inference: transcriptAnswer([{ start: 0, end: 1, text: 'Outra transcrição.' }]) },
      {
        dataDir: t.dataDir,
        fakeDiarization: { turns: [turn(0, 2, 5), turn(2, 4, 3), turn(4, 8, 5)] }
      }
    )
    try {
      expect(next.engine.getMeeting(meeting.id)).toMatchObject({
        stage: 'interrupted',
        failureReason: 'Meeting Copilot quit before its Speakers were told apart'
      })
      expect(await audioFilesOf(next, meeting.id)).toHaveLength(2)

      await next.engine.finishMeeting(meeting.id)
      await next.waitForStage(meeting.id, 'ready')

      expect(stagesOf(next.events, meeting.id)).toEqual([
        'separating-speakers',
        'summarizing',
        'ready'
      ])
      expect(spokenBy(next.engine.getMeeting(meeting.id)!)).toEqual([
        ['Oi, tudo bem?', 'Speaker 1'],
        ['Bom dia.', 'Me'],
        ['Tudo ótimo.', 'Speaker 2'],
        ['Vamos começar.', 'Speaker 1'],
        ['Pode ser.', 'Speaker 1']
      ])
      expect(await audioFilesOf(next, meeting.id)).toEqual([])
      expect(next.engine.getMeeting(meeting.id)!.summary).not.toBeNull()
    } finally {
      await next.dispose()
    }
  })

  test('quit while being summarized, after its audio was deleted, is ready with a Summary to generate again', async () => {
    t = await startWithFakeWhisperServer(twoChannels, { fakeDiarization: { turns: [] } })
    t.llm.answerWith(() => ({ body: chatCompletion(emptySummary()), delayMs: 60_000 }))
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, {
      microphone: tone(MICROPHONE_MS),
      system: tone(SYSTEM_MS)
    })
    await t.engine.stopMeeting(meeting.id)
    await t.waitForStage(meeting.id, 'summarizing')

    const next = await startWithFakeWhisperServer(twoChannels, { dataDir: t.dataDir })
    try {
      expect(next.engine.getMeeting(meeting.id)).toMatchObject({
        stage: 'ready',
        summaryFailureReason: 'Meeting Copilot quit before the Summary finished'
      })
    } finally {
      await next.dispose()
    }
  })
})

// A call recorded live, from the fixtures decoded to PCM: first the User says the planning clip
// (one macOS `say` voice) on the microphone, then, after a second, the other side of the call
// says tests/fixtures/speakers-pt-br.m4a (five turns by three other `say` voices, see
// speaker-separation.test.ts) on the system audio.
async function recordCall(engine: TestEngine): Promise<{ meetingId: string; handoverMs: number }> {
  const mine = await decodeToPcm(fixturePath('planning-pt-br.m4a'))
  const theirs = await decodeToPcm(fixturePath('speakers-pt-br.m4a'))
  const handoverMs = Math.round(mine.length / 16) + 1_000
  const meeting = await engine.engine.startMeeting()
  appendBothInFrames(engine.engine, meeting.id, {
    microphone: mine,
    system: concat(zeros(handoverMs), theirs)
  })
  await engine.engine.stopMeeting(meeting.id)
  await engine.waitForStage(meeting.id, 'ready')
  return { meetingId: meeting.id, handoverMs }
}

describe.skipIf(!diarizationModels)(
  `telling the other side of a live call apart with sherpa-onnx (${missingDiarizationModelsMessage})`,
  () => {
    test('labels the three voices on the system audio, and the microphone stays "Me"', async () => {
      // The fake whisper-server "transcribes" each Channel into one Segment per turn, so this
      // checks Speaker separation alone, on the real audio.
      const mineMs = Math.round((await decodeToPcm(fixturePath('planning-pt-br.m4a'))).length / 16)
      const theirsMs = Math.round(
        (await decodeToPcm(fixturePath('speakers-pt-br.m4a'))).length / 16
      )
      const handoverS = (mineMs + 1_000) / 1000
      const turns = [
        [0, 5.4],
        [6.0, 10.7],
        [11.3, 15.7],
        [16.3, 21.4],
        [22.0, 25.6]
      ]
      t = await startWithFakeWhisperServer(
        {
          inferenceByDurationMs: {
            [mineMs]: transcriptAnswer([{ start: 0, end: mineMs / 1000, text: 'Eu.' }]),
            [mineMs + 1_000 + theirsMs]: transcriptAnswer(
              turns.map(([start, end], i) => ({
                start: handoverS + start,
                end: handoverS + end,
                text: `Turno ${i + 1}.`
              }))
            )
          }
        },
        { diarization: {} }
      )

      const { meetingId } = await recordCall(t)

      const meeting = t.engine.getMeeting(meetingId)!
      expect(stagesOf(t.events, meetingId)).toContain('separating-speakers')
      expect(spokenBy(meeting)).toEqual([
        ['Eu.', 'Me'],
        ['Turno 1.', 'Speaker 1'],
        ['Turno 2.', 'Speaker 2'],
        ['Turno 3.', 'Speaker 3'],
        ['Turno 4.', 'Speaker 1'],
        ['Turno 5.', 'Speaker 2']
      ])
    })

    test.skipIf(!whisperModel)(
      'labels a real transcription of both Channels and keeps nothing of the voices on disk',
      async () => {
        t = await startTestEngine({ diarization: {} })

        const { meetingId, handoverMs } = await recordCall(t)

        const meeting = t.engine.getMeeting(meetingId)!
        const mine = meeting.finalTranscript.filter((s) => s.channel === 'microphone')
        expect(mine.length).toBeGreaterThan(0)
        expect(mine.every((s) => s.speaker === 'Me' && s.startMs < handoverMs)).toBe(true)
        const byText = (words: string): string | null | undefined =>
          meeting.finalTranscript.find(
            (s) => s.channel === 'system' && s.text.toLowerCase().includes(words)
          )?.speaker
        expect(byText('bom dia')).toBe('Speaker 1')
        expect(byText('pagamento')).toBe('Speaker 2')
        expect(byText('desempenho?')).toBe('Speaker 3')
        expect(meeting.speakers.map((s) => s.label)).toEqual([
          'Speaker 1',
          'Speaker 2',
          'Speaker 3'
        ])
        // ADR 0004: no audio and no voice data left behind, only the database.
        // whisper-server is still up (idle): the record of its process ID and port stays meanwhile.
        const entries = await readdir(t.dataDir, { recursive: true, withFileTypes: true })
        const files = entries
          .filter((e) => e.isFile() && basename(e.parentPath) !== 'whisper-servers')
          .map((e) => e.name)
        expect(files.filter((f) => !f.startsWith('meeting-copilot.sqlite'))).toEqual([])
      }
    )
  }
)
