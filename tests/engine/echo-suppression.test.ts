import { afterEach, describe, expect, test } from 'vitest'
import type { EngineEvent, Segment } from '../../src/engine'
import type { TestEngine } from '../support/engine'
import {
  startWithFakeWhisperServer,
  transcriptAnswer,
  type FakeWhisperTestEngine
} from '../support/fake-whisper'
import { appendBothInFrames, appendInFrames, concat, tone, zeros } from '../support/pcm'

let t: TestEngine | undefined
afterEach(async () => {
  await t?.dispose()
  t = undefined
})

/**
 * A call on speakers: the microphone (3 s of audio) picks up what the system audio (4 s) says,
 * a moment later, and the User also talks over the others once.
 */
const callOnSpeakers = {
  inferenceByDurationMs: {
    3_000: transcriptAnswer([
      { start: 0.2, end: 0.9, text: 'Bom dia, pessoal.' },
      { start: 1.05, end: 2.0, text: 'Vamos fazer o deploy na quarta-feira.' },
      { start: 1.5, end: 2.9, text: 'Mas quem cuida do rollback?' }
    ]),
    4_000: transcriptAnswer([
      { start: 1.0, end: 2.0, text: 'Vamos fazer o deploy na quarta-feira.' },
      { start: 2.2, end: 3.8, text: 'E o checkout fica para a próxima sprint.' }
    ])
  }
}

async function recordCall(t: TestEngine): Promise<string> {
  const meeting = await t.engine.startMeeting()
  appendBothInFrames(t.engine, meeting.id, { microphone: tone(3_000), system: tone(4_000) })
  await t.engine.stopMeeting(meeting.id)
  await t.waitForStage(meeting.id, 'ready')
  return meeting.id
}

const transcriptOf = (t: TestEngine, meetingId: string): [string | null, string][] =>
  t.engine.getMeeting(meetingId)!.finalTranscript.map((s) => [s.speaker, s.text])

describe('a live Meeting recorded with the call on speakers', () => {
  test('drops from the Final Transcript the "Me" Segments that echo the system audio, keeping the User talking over others', async () => {
    t = await startWithFakeWhisperServer(callOnSpeakers)

    const meetingId = await recordCall(t)

    expect(transcriptOf(t, meetingId)).toEqual([
      ['Me', 'Bom dia, pessoal.'],
      ['Others', 'Vamos fazer o deploy na quarta-feira.'],
      ['Me', 'Mas quem cuida do rollback?'],
      ['Others', 'E o checkout fica para a próxima sprint.']
    ])
  })

  test('keeps every "Me" Segment when the User turned echo removal off', async () => {
    t = await startWithFakeWhisperServer(callOnSpeakers)
    expect(t.engine.getSettings().removeEcho).toBe(true)

    expect(t.engine.updateSettings({ removeEcho: false }).removeEcho).toBe(false)
    const meetingId = await recordCall(t)

    expect(transcriptOf(t, meetingId)).toEqual([
      ['Me', 'Bom dia, pessoal.'],
      ['Others', 'Vamos fazer o deploy na quarta-feira.'],
      ['Me', 'Vamos fazer o deploy na quarta-feira.'],
      ['Me', 'Mas quem cuida do rollback?'],
      ['Others', 'E o checkout fica para a próxima sprint.']
    ])
  })
})

/** Every Provisional Transcript Segment the engine announced, latest version of each. */
function provisionalSegments(events: EngineEvent[], meetingId: string): Segment[] {
  const byId = new Map<number, Segment>()
  for (const event of events) {
    if (event.type !== 'provisional-segments' || event.meetingId !== meetingId) continue
    for (const segment of event.segments) byId.set(segment.id, segment)
  }
  return [...byId.values()].sort((a, b) => a.startMs - b.startMs)
}

async function untilWhisperGot(t: FakeWhisperTestEngine, requests: number): Promise<void> {
  while ((await t.whisperRequests()).length < requests) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** whisper-server's answer, texts as given (whisper puts a space before every word). */
const whisperSays = (...segments: { start: number; end: number; text: string }[]) => ({
  body: { language: 'portuguese', segments }
})

describe('the Provisional Transcript of a call on speakers', () => {
  /**
   * The system audio says one phrase (its chunk is transcribed first); the microphone picks it
   * up, cut mid-word by its chunk's end, then the User says something of their own.
   */
  const answers = [
    whisperSays({ start: 0.5, end: 3.5, text: ' Vamos fazer o deploy na quarta-feira.' }),
    whisperSays({ start: 0.6, end: 4.5, text: ' Vamos fazer o deploy na quarta-fe' }),
    whisperSays(
      { start: 0, end: 0.3, text: 'ira.' },
      { start: 0.5, end: 3, text: ' Mas quem cuida do rollback?' }
    )
  ]

  async function recordProvisional(t: FakeWhisperTestEngine): Promise<string> {
    const meeting = await t.engine.startMeeting()
    appendBothInFrames(t.engine, meeting.id, {
      microphone: concat(tone(4_500), zeros(800)),
      system: concat(tone(3_500), zeros(1_800))
    })
    // The microphone's second phrase comes once its first one is being transcribed.
    await untilWhisperGot(t, 2)
    appendInFrames(t.engine, meeting.id, 'microphone', concat(tone(3_500), zeros(800)))
    await t.waitForEvent(() =>
      provisionalSegments(t.events, meeting.id).some((s) => s.text.includes('rollback'))
    )
    return meeting.id
  }

  test('never shows a "Me" Segment that echoes what "Others" already said, nor the rest of its last word', async () => {
    const fake = await startWithFakeWhisperServer({ inference: answers })
    t = fake

    const meetingId = await recordProvisional(fake)

    const expected = [
      ['system', 'Others', 'Vamos fazer o deploy na quarta-feira.'],
      ['microphone', 'Me', 'Mas quem cuida do rollback?']
    ]
    const described = (segments: Segment[]) => segments.map((s) => [s.channel, s.speaker, s.text])
    expect(described(provisionalSegments(t.events, meetingId))).toEqual(expected)
    expect(described(t.engine.getProvisionalTranscript(meetingId))).toEqual(expected)
  })

  test('shows every "Me" Segment when echo removal is off', async () => {
    const fake = await startWithFakeWhisperServer({ inference: answers })
    t = fake
    t.engine.updateSettings({ removeEcho: false })

    const meetingId = await recordProvisional(fake)

    expect(t.engine.getProvisionalTranscript(meetingId).map((s) => s.text)).toEqual([
      'Vamos fazer o deploy na quarta-feira.',
      'Vamos fazer o deploy na quarta-feira.',
      'Mas quem cuida do rollback?'
    ])
  })
})
