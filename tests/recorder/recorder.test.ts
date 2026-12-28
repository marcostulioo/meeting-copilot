import { afterEach, describe, expect, test, vi } from 'vitest'
import { createRecorder, type Recorder, type RecorderState } from '../../src/recorder/recorder'
import type { TestEngine } from '../support/engine'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { tone, zeros } from '../support/pcm'
import { FakeCapture, ManualClock } from './fakes'

let t: TestEngine | undefined
let recorder: Recorder | undefined
afterEach(async () => {
  vi.restoreAllMocks()
  recorder?.dispose()
  recorder = undefined
  await t?.dispose()
  t = undefined
})

async function setUp() {
  t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
  const capture = new FakeCapture()
  const clock = new ManualClock()
  const notified: string[] = []
  recorder = createRecorder({
    engine: t.engine,
    capture,
    clock,
    notify: (warning) => notified.push(warning.message)
  })
  const states: RecorderState[] = []
  recorder.subscribe((state) => states.push(state))
  return { t, recorder, capture, clock, notified, states }
}

const recordingOf = (recorder: Recorder) => {
  const state = recorder.state
  if (state.status !== 'recording') throw new Error(`not recording: ${state.status}`)
  return state
}

describe('the recorder', () => {
  test('is idle with the capture closed until the User starts a Meeting', async () => {
    const { recorder, capture } = await setUp()

    expect(recorder.state).toEqual({ status: 'idle' })
    expect(capture.isOpen).toBe(false)
  })

  test('starts a live Meeting and opens the capture', async () => {
    const { t, recorder, capture, clock } = await setUp()
    clock.set(1_000)

    await recorder.toggle()

    const [meeting] = t.engine.listMeetings()
    expect(meeting).toMatchObject({ source: 'live', stage: 'recording' })
    expect(recorder.state).toEqual({
      status: 'recording',
      meetingId: meeting.id,
      startedAt: 1_000,
      warnings: []
    })
    expect(capture.isOpen).toBe(true)
  })

  test('feeds captured frames to the Meeting and stops it, closing the capture', async () => {
    const { t, recorder, capture } = await setUp()
    await recorder.toggle()
    const { meetingId } = recordingOf(recorder)

    for (let i = 0; i < 20; i++) {
      recorder.appendFrame('microphone', tone(100))
      recorder.appendFrame('system', tone(100))
    }
    const transcribing = t.waitForStage(meetingId, 'transcribing')
    await recorder.toggle()

    await transcribing
    expect(capture.isOpen).toBe(false)
    expect(recorder.state).toEqual({ status: 'idle' })
    // The engine got 2 s of audio on each Channel.
    expect(t.engine.getMeeting(meetingId)?.durationMs).toBe(2_000)
  })

  test('drops frames that arrive when no Meeting is recording', async () => {
    const { t, recorder } = await setUp()

    recorder.appendFrame('microphone', tone(100))
    await recorder.toggle()
    const { meetingId } = recordingOf(recorder)
    recorder.appendFrame('microphone', tone(100))
    await recorder.toggle()
    recorder.appendFrame('microphone', tone(100))

    expect(t.engine.getMeeting(meetingId)?.durationMs).toBe(100)
  })

  test('stops telling a subscriber that unsubscribed', async () => {
    const { recorder } = await setUp()
    const seen: RecorderState[] = []
    const unsubscribe = recorder.subscribe((state) => seen.push(state))

    unsubscribe()
    await recorder.toggle()

    expect(seen).toEqual([])
  })

  test('ignores a second start or stop while the first is still under way', async () => {
    const { t, recorder, capture } = await setUp()

    await Promise.all([recorder.toggle(), recorder.toggle()])
    expect(t.engine.listMeetings()).toHaveLength(1)
    expect(capture.opened).toBe(1)

    await Promise.all([recorder.toggle(), recorder.toggle()])
    expect(recorder.state).toEqual({ status: 'idle' })
    expect(t.engine.listMeetings()).toHaveLength(1)
  })
})

describe('the Channel silent warning', () => {
  test('warns when the microphone delivers only silence, and clears once it has sound', async () => {
    const { recorder, notified } = await setUp()
    await recorder.toggle()

    for (let i = 0; i < 50; i++) {
      recorder.appendFrame('microphone', zeros(100))
      recorder.appendFrame('system', tone(100))
    }

    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({ kind: 'channel-silent', channel: 'microphone', soft: false })
    ])
    expect(notified).toEqual([expect.stringMatching(/microphone/i)])

    recorder.appendFrame('microphone', tone(100))
    expect(recordingOf(recorder).warnings).toEqual([])
  })

  test('shows a silent system audio as a soft warning, without a notification', async () => {
    const { recorder, notified } = await setUp()
    await recorder.toggle()

    for (let i = 0; i < 50; i++) {
      recorder.appendFrame('microphone', tone(100))
      recorder.appendFrame('system', zeros(100))
    }

    // A call app may output digital silence while nobody else talks.
    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({ kind: 'channel-silent', channel: 'system', soft: true })
    ])
    expect(notified).toEqual([])
  })
})

describe('while recording', () => {
  test('tells its subscribers every second, so the elapsed time stays current, and stops on stop', async () => {
    const { recorder, clock, states } = await setUp()
    await recorder.toggle()
    states.length = 0

    clock.advance(3_000)
    expect(states).toHaveLength(3)

    await recorder.toggle()
    states.length = 0
    clock.advance(3_000)
    expect(states).toEqual([])
    expect(clock.activeTimers).toBe(0)
  })

  test('warns when neither Channel delivers a frame for 5 seconds, and clears when frames return', async () => {
    const { recorder, clock, notified } = await setUp()
    await recorder.toggle()
    recorder.reportCapture({ type: 'opened', channel: 'microphone' })

    clock.advance(4_000)
    recorder.appendFrame('microphone', tone(100))
    clock.advance(4_000)
    expect(recordingOf(recorder).warnings).toEqual([])

    clock.advance(1_000)
    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({ kind: 'all-channels-silent', channel: null, soft: false })
    ])
    expect(notified).toEqual([expect.stringMatching(/no audio from either Channel/i)])

    recorder.appendFrame('system', zeros(100))
    expect(recordingOf(recorder).warnings).toEqual([])
  })
})

describe('capture reports', () => {
  test('give a Channel that just opened 5 seconds to deliver frames before warning', async () => {
    const { recorder, clock } = await setUp()
    await recorder.toggle()

    // Opening the capture window and its Channels can take seconds on the first recording.
    clock.advance(4_000)
    recorder.reportCapture({ type: 'opened', channel: 'system' })
    clock.advance(4_000)
    expect(recordingOf(recorder).warnings).toEqual([])

    clock.advance(1_000)
    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({ kind: 'all-channels-silent' })
    ])
  })

  test('leave a Channel that has not opened yet to the pending report, not the silence check', async () => {
    const { recorder, clock, notified } = await setUp()
    await recorder.toggle()

    // Both permission prompts are up: the capture page reports them as pending.
    clock.advance(10_000)
    recorder.reportCapture({ type: 'pending', channel: 'microphone' })

    expect(recordingOf(recorder).warnings.map((w) => w.kind)).toEqual(['permission-pending'])
    expect(notified).toHaveLength(1)
  })

  test('warn while a Channel waits on a permission prompt, until it opens', async () => {
    const { recorder, notified } = await setUp()
    await recorder.toggle()

    recorder.reportCapture({ type: 'pending', channel: 'system' })
    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({ kind: 'permission-pending', channel: 'system' })
    ])
    expect(notified).toEqual([expect.stringMatching(/macOS prompt/)])

    recorder.reportCapture({ type: 'opened', channel: 'system' })
    expect(recordingOf(recorder).warnings).toEqual([])
  })

  test('warn about a missing permission when a Channel is refused', async () => {
    const { recorder } = await setUp()
    await recorder.toggle()

    recorder.reportCapture({ type: 'pending', channel: 'microphone' })
    recorder.reportCapture({ type: 'denied', channel: 'microphone' })

    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({
        kind: 'permission-missing',
        channel: 'microphone',
        message: expect.stringContaining('Privacy & Security › Microphone')
      })
    ])
  })

  test('warn when a Channel’s track ends: a missing permission, or a microphone unplugged', async () => {
    const { recorder } = await setUp()
    await recorder.toggle()

    recorder.reportCapture({ type: 'opened', channel: 'system' })
    recorder.reportCapture({ type: 'ended', channel: 'system' })
    recorder.reportCapture({ type: 'ended', channel: 'microphone' })

    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({
        kind: 'channel-ended',
        channel: 'system',
        message: expect.stringContaining('System Audio Recording')
      }),
      expect.objectContaining({
        kind: 'channel-ended',
        channel: 'microphone',
        message: expect.stringMatching(/connected.*Microphone/)
      })
    ])
  })

  test('do not add the Channel silent warning to a Channel already known to be broken', async () => {
    const { recorder, notified } = await setUp()
    await recorder.toggle()

    recorder.reportCapture({ type: 'denied', channel: 'microphone' })
    for (let i = 0; i < 50; i++) recorder.appendFrame('system', tone(100))

    expect(recordingOf(recorder).warnings.map((w) => w.kind)).toEqual(['permission-missing'])
    expect(notified).toHaveLength(1)
  })

  test('warn on both Channels when the whole capture fails, e.g. its window crashed', async () => {
    const { recorder } = await setUp()
    await recorder.toggle()

    recorder.captureFailed('capture stopped (crashed)')

    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({ kind: 'capture-failed', channel: 'microphone' }),
      expect.objectContaining({
        kind: 'capture-failed',
        channel: 'system',
        message: "Can't record the system audio: capture stopped (crashed)"
      })
    ])
  })

  test('warn with the reason when a Channel fails to open', async () => {
    const { recorder } = await setUp()
    await recorder.toggle()

    recorder.reportCapture({ type: 'failed', channel: 'microphone', message: 'no input device' })

    expect(recordingOf(recorder).warnings).toEqual([
      expect.objectContaining({
        kind: 'capture-failed',
        message: "Can't record the microphone: no input device"
      })
    ])
  })

  test('are ignored when no Meeting is recording', async () => {
    const { recorder, notified } = await setUp()

    recorder.reportCapture({ type: 'denied', channel: 'microphone' })

    expect(recorder.state).toEqual({ status: 'idle' })
    expect(notified).toEqual([])
  })
})

describe('stopping a given Meeting (the Provisional Transcript window’s stop button)', () => {
  test('stops the Meeting it is recording as its own stop does, closing the capture', async () => {
    const { t, recorder, capture, clock, states } = await setUp()
    await recorder.toggle()
    const { meetingId } = recordingOf(recorder)
    recorder.appendFrame('microphone', tone(100))

    await recorder.stopMeeting(meetingId)

    expect(t.engine.getMeeting(meetingId)?.stage).not.toBe('recording')
    expect(states.map((s) => s.status)).toContain('stopping')
    expect(recorder.state).toEqual({ status: 'idle' })
    expect(capture.isOpen).toBe(false)
    expect(clock.activeTimers).toBe(0)
  })

  test('does nothing when the menu bar is already stopping that Meeting', async () => {
    const { recorder, notified } = await setUp()
    await recorder.toggle()
    const { meetingId } = recordingOf(recorder)

    const menuBarStop = recorder.toggle()
    await expect(recorder.stopMeeting(meetingId)).resolves.toBeUndefined()
    await menuBarStop

    expect(recorder.state).toEqual({ status: 'idle' })
    expect(notified).toEqual([])
  })

  test('never starts a Meeting, and leaves one it is not recording to the engine', async () => {
    const { t, recorder, capture } = await setUp()

    await expect(recorder.stopMeeting('unknown')).rejects.toThrow(/No Meeting is recording/)
    expect(t.engine.listMeetings()).toEqual([])

    // Recording without the recorder (nothing in the app does, but the engine allows it).
    const meeting = await t.engine.startMeeting()
    await recorder.stopMeeting(meeting.id)
    expect(t.engine.getMeeting(meeting.id)?.stage).not.toBe('recording')
    expect(capture.isOpen).toBe(false)
  })
})

describe('Mark moment (its global shortcut)', () => {
  test('marks the moment of the Meeting it records, in its User Notes', async () => {
    const { t, recorder } = await setUp()
    await recorder.toggle()
    const { meetingId } = recordingOf(recorder)
    for (let i = 0; i < 10; i++) {
      recorder.appendFrame('microphone', tone(100))
      recorder.appendFrame('system', tone(100))
    }

    recorder.markMoment()

    expect(t.engine.getMeeting(meetingId)?.userNotes).toBe('★ Marked at 0:01')
  })

  test('does nothing when no Meeting is recording', async () => {
    const { t, recorder } = await setUp()

    recorder.markMoment()

    expect(t.engine.listMeetings()).toEqual([])
  })

  test('a mark the engine refuses (the Meeting just stopped) is dropped', async () => {
    const { t, recorder } = await setUp()
    await recorder.toggle()
    vi.spyOn(t.engine, 'markMoment').mockImplementation(() => {
      throw new Error('not being recorded')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(() => recorder.markMoment()).not.toThrow()
  })
})

describe('when something else ends the Meeting', () => {
  test('goes back to idle and closes the capture when the Meeting is stopped elsewhere', async () => {
    const { t, recorder, capture, clock } = await setUp()
    await recorder.toggle()
    const { meetingId } = recordingOf(recorder)

    // E.g. the stop button of the Provisional Transcript window.
    recorder.appendFrame('microphone', tone(100))
    await t.engine.stopMeeting(meetingId)

    expect(recorder.state).toEqual({ status: 'idle' })
    expect(capture.isOpen).toBe(false)
    expect(clock.activeTimers).toBe(0)
  })

  test('goes back to idle when the Meeting is deleted while recording', async () => {
    const { t, recorder, capture } = await setUp()
    await recorder.toggle()

    await t.engine.deleteMeeting(recordingOf(recorder).meetingId)

    expect(recorder.state).toEqual({ status: 'idle' })
    expect(capture.isOpen).toBe(false)
  })

  test('keeps the Meeting and warns when the capture could not be opened', async () => {
    const { recorder, capture } = await setUp()
    capture.failToOpen = new Error('no window')

    await recorder.toggle()

    expect(recordingOf(recorder).warnings.map((w) => [w.kind, w.channel])).toEqual([
      ['capture-failed', 'microphone'],
      ['capture-failed', 'system']
    ])
    await recorder.toggle()
    expect(recorder.state).toEqual({ status: 'idle' })
  })

  test('tells the User when the Meeting could not start, and stays idle', async () => {
    const { t, recorder, capture, notified } = await setUp()
    await t.engine.startMeeting()

    await recorder.toggle()

    expect(recorder.state).toEqual({ status: 'idle' })
    expect(capture.isOpen).toBe(false)
    expect(notified).toEqual(["Couldn't start the Meeting: A Meeting is already being recorded"])
  })

  test('tells the User when the Meeting could not be stopped, and goes back to idle', async () => {
    const { t, recorder, notified } = await setUp()
    await recorder.toggle()
    await t.engine.close()

    await recorder.toggle()

    expect(recorder.state).toEqual({ status: 'idle' })
    expect(notified).toEqual([expect.stringMatching(/^Couldn't stop the Meeting: /)])
  })

  test('closes the capture and stops listening when disposed mid-recording', async () => {
    const { t, recorder, capture, clock } = await setUp()
    await recorder.toggle()
    const { meetingId } = recordingOf(recorder)

    recorder.dispose()

    expect(capture.isOpen).toBe(false)
    expect(clock.activeTimers).toBe(0)
    // The Meeting keeps recording in the engine: closing the engine leaves it interrupted.
    expect(t.engine.getMeeting(meetingId)?.stage).toBe('recording')
  })
})
