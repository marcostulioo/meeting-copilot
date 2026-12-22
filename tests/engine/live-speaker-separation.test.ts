import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, MeetingDetail } from '../../src/engine'
import type { FakeDiarization, TestEngine } from '../support/engine'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { appendBothInFrames, tone, zeros } from '../support/pcm'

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
