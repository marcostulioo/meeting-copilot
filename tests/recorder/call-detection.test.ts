import { afterEach, describe, expect, test } from 'vitest'
import { DEFAULT_CALL_APPS } from '../../src/engine'
import {
  BROWSER_CALL_AFTER_MS,
  CALL_ENDED_AFTER_MS,
  CALL_ENDED_WITHOUT_MICROPHONE_AFTER_MS,
  createCallDetection,
  type Call,
  type CallDetection,
  type CallSettings,
  type OfferAnswer
} from '../../src/recorder/call-detection'
import type { AudioApp, AudioUse, CallWatcherStatus } from '../../src/recorder/call-watcher'
import { createRecorder, type Recorder } from '../../src/recorder/recorder'
import type { TestEngine } from '../support/engine'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'
import { FakeCapture, ManualClock } from './fakes'

const ZOOM: AudioApp = { bundleId: 'us.zoom.xos', name: 'zoom.us' }
const TEAMS: AudioApp = { bundleId: 'com.microsoft.teams2', name: 'Microsoft Teams' }
const CHROME: AudioApp = { bundleId: 'com.google.Chrome', name: 'Google Chrome' }
const VOICE_MEMOS: AudioApp = { bundleId: 'com.apple.VoiceMemos', name: 'Voice Memos' }

/** Stands in for the helper process: the test says who uses audio, and whether it runs. */
class FakeWatcher {
  status: CallWatcherStatus = { state: 'off' }
  starts = 0
  constructor(
    private readonly handlers: {
      onAudio(use: AudioUse): void
      onStatus(status: CallWatcherStatus): void
    }
  ) {}

  get running(): boolean {
    return this.status.state === 'running'
  }

  start(): void {
    if (this.running) return
    this.starts++
    this.setStatus({ state: 'running' })
  }

  async stop(): Promise<void> {
    if (this.status.state === 'unavailable') return
    this.setStatus({ state: 'off' })
  }

  /** Core Audio reports who uses the microphone (input) and the speakers (output) now. */
  report(input: AudioApp[], output: AudioApp[] = input): void {
    if (!this.running) throw new Error('the watcher is not running')
    this.handlers.onAudio({ input, output })
  }

  fail(reason: string): void {
    this.setStatus({ state: 'failed', reason })
  }

  private setStatus(status: CallWatcherStatus): void {
    this.status = status
    this.handlers.onStatus(status)
  }
}

interface Offer {
  call: Call
  answer: OfferAnswer
  closed: boolean
}

let t: TestEngine | undefined
let recorder: Recorder | undefined
let detection: CallDetection | undefined
afterEach(async () => {
  await detection?.dispose()
  detection = undefined
  recorder?.dispose()
  recorder = undefined
  await t?.dispose()
  t = undefined
})

async function setUp(changes: Partial<CallSettings> = {}) {
  t = await startWithFakeWhisperServer({ inference: transcriptAnswer([]) })
  const clock = new ManualClock()
  recorder = createRecorder({ engine: t.engine, capture: new FakeCapture(), clock })
  const settings: CallSettings = {
    offerToRecordCalls: true,
    stopWhenCallEnds: true,
    callApps: [...DEFAULT_CALL_APPS],
    ...changes
  }
  const offers: Offer[] = []
  const stopped: Call[] = []
  let watcher: FakeWatcher | undefined
  detection = createCallDetection({
    settings: () => ({ ...settings, callApps: [...settings.callApps] }),
    recorder,
    clock,
    createWatcher: (handlers) => (watcher = new FakeWatcher(handlers)),
    offer(call, answer) {
      const offer: Offer = { call, answer, closed: false }
      offers.push(offer)
      return { close: () => void (offer.closed = true) }
    },
    stoppedBecauseCallEnded: (call) => stopped.push(call)
  })
  const openOffers = (): Call[] => offers.filter((o) => !o.closed).map((o) => o.call)
  return {
    t,
    recorder,
    detection,
    clock,
    settings,
    watcher: watcher!,
    offers,
    openOffers,
    stopped,
    /** Waits for the Meeting a stop or start set going (the engine answers asynchronously). */
    settle: () => new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('offering to record a call', () => {
  test('is off by default: no helper runs and nothing is offered', async () => {
    const { watcher, detection } = await setUp({
      offerToRecordCalls: false,
      stopWhenCallEnds: false
    })

    expect(watcher.starts).toBe(0)
    expect(detection.status.watcher).toEqual({ state: 'off' })
  })

  test('offers once when a call app opens the microphone, and Record starts a Meeting', async () => {
    const { watcher, offers, recorder, openOffers, settle, t } = await setUp()
    expect(watcher.running).toBe(true)

    watcher.report([ZOOM])

    expect(offers.map((o) => o.call)).toEqual([{ bundleId: 'us.zoom.xos', name: 'Zoom' }])
    offers[0].answer.accept()
    await settle()
    expect(recorder.state.status).toBe('recording')
    expect(t.engine.listMeetings()).toHaveLength(1)
    expect(openOffers()).toEqual([])
  })

  test('never starts a Meeting on its own', async () => {
    const { watcher, recorder, clock, openOffers } = await setUp()

    watcher.report([ZOOM])
    clock.advance(60 * 60_000)

    expect(recorder.state.status).toBe('idle')
    expect(openOffers()).toHaveLength(1)
  })

  test('muting and unmuting during the call offers nothing more', async () => {
    const { watcher, offers, clock } = await setUp()
    watcher.report([ZOOM])

    watcher.report([], [ZOOM])
    clock.advance(CALL_ENDED_AFTER_MS + 5_000)
    watcher.report([ZOOM])
    // Some apps let go of the microphone and the speakers for a moment.
    watcher.report([], [])
    clock.advance(CALL_ENDED_AFTER_MS - 1)
    watcher.report([ZOOM])

    expect(offers).toHaveLength(1)
  })

  test('"Not now" means no more offers for this call; the next call is offered again', async () => {
    const { watcher, offers, clock, recorder } = await setUp()
    watcher.report([ZOOM])
    offers[0].answer.dismiss()

    watcher.report([])
    watcher.report([ZOOM])
    expect(offers).toHaveLength(1)

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS)
    watcher.report([ZOOM])
    expect(offers).toHaveLength(2)
    // Answering an offer the User already dismissed does nothing.
    offers[0].answer.accept()
    expect(recorder.state.status).toBe('idle')
  })

  test('goes away when the call ends before the User answers; a late Record does nothing', async () => {
    const { watcher, offers, openOffers, clock, recorder } = await setUp()
    watcher.report([ZOOM])

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS)

    expect(openOffers()).toEqual([])
    offers[0].answer.accept()
    expect(recorder.state.status).toBe('idle')
  })

  test('goes away when the User starts the Meeting from the menu bar or the shortcut', async () => {
    const { watcher, openOffers, recorder, offers, t } = await setUp()
    watcher.report([ZOOM])

    await recorder.toggle()

    expect(openOffers()).toEqual([])
    offers[0].answer.accept()
    expect(t.engine.listMeetings()).toHaveLength(1)
  })

  test('is not made while a Meeting records: that call becomes part of it', async () => {
    const { watcher, offers, recorder, clock, stopped, settle } = await setUp()
    await recorder.toggle()

    watcher.report([TEAMS])
    expect(offers).toEqual([])

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()
    expect(stopped).toEqual([{ bundleId: TEAMS.bundleId, name: 'Microsoft Teams' }])
    expect(recorder.state.status).toBe('idle')
  })

  test('apps that are not call apps are never offered, but Settings lists them as recently seen', async () => {
    const { watcher, offers, detection } = await setUp()

    watcher.report([VOICE_MEMOS])
    watcher.report([ZOOM, VOICE_MEMOS])
    watcher.report([])

    expect(offers.map((o) => o.call.bundleId)).toEqual([ZOOM.bundleId])
    expect(detection.status.recentMicrophoneApps).toEqual([ZOOM, VOICE_MEMOS])
  })

  test('only one offer is on screen at a time', async () => {
    const { watcher, offers } = await setUp()

    watcher.report([ZOOM])
    watcher.report([ZOOM, TEAMS])

    expect(offers.map((o) => o.call.bundleId)).toEqual([ZOOM.bundleId])
  })

  test('a call that starts while another offer is up is offered once that one is answered', async () => {
    const { watcher, offers } = await setUp()
    watcher.report([ZOOM])
    watcher.report([ZOOM, TEAMS])

    offers[0].answer.dismiss()

    expect(offers.map((o) => o.call.bundleId)).toEqual([ZOOM.bundleId, TEAMS.bundleId])
  })

  test('a call that started while a Meeting was starting is offered if the start failed', async () => {
    const { watcher, offers, recorder, t } = await setUp()
    const startMeeting = t.engine.startMeeting
    let failStart: (error: Error) => void = () => {}
    t.engine.startMeeting = () =>
      new Promise((_, reject) => {
        failStart = reject
      })
    const starting = recorder.toggle()
    watcher.report([ZOOM])
    expect(offers).toEqual([])

    failStart(new Error('disk full'))
    await starting
    t.engine.startMeeting = startMeeting

    expect(recorder.state.status).toBe('idle')
    expect(offers.map((o) => o.call.bundleId)).toEqual([ZOOM.bundleId])
  })

  test('an app the User added is named as the helper names it; bundle ids match in any case', async () => {
    const calls = { bundleId: 'com.example.Calls', name: 'Example Calls' }
    const { watcher, offers } = await setUp({ callApps: ['COM.EXAMPLE.CALLS'] })

    watcher.report([ZOOM])
    watcher.report([calls])

    expect(offers.map((o) => o.call)).toEqual([calls])
  })
})

describe('a browser', () => {
  test('counts as a call only once it kept the microphone for a while', async () => {
    const { watcher, offers, clock } = await setUp()

    watcher.report([CHROME])
    clock.advance(BROWSER_CALL_AFTER_MS - 1)
    expect(offers).toEqual([])

    clock.advance(1)
    expect(offers.map((o) => o.call)).toEqual([
      { bundleId: CHROME.bundleId, name: 'Google Chrome' }
    ])
  })

  test('using the microphone briefly (voice search, dictation) is not a call', async () => {
    const { watcher, offers, clock } = await setUp()

    watcher.report([CHROME])
    clock.advance(5_000)
    watcher.report([], [CHROME])
    clock.advance(BROWSER_CALL_AFTER_MS)
    watcher.report([CHROME])
    clock.advance(BROWSER_CALL_AFTER_MS - 1)

    expect(offers).toEqual([])
  })

  test('using the microphone briefly during an in-person Meeting does not stop it', async () => {
    const { watcher, recorder, clock, stopped, settle } = await setUp()
    await recorder.toggle()

    watcher.report([CHROME])
    clock.advance(5_000)
    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS * 2)
    await settle()

    expect(stopped).toEqual([])
    expect(recorder.state.status).toBe('recording')
  })
})

describe('stopping when the call ends', () => {
  async function recordingAZoomCall(changes: Partial<CallSettings> = {}) {
    const setup = await setUp(changes)
    setup.watcher.report([ZOOM])
    setup.offers[0].answer.accept()
    await setup.settle()
    expect(setup.recorder.state.status).toBe('recording')
    return setup
  }

  test('stops the Meeting once the call app left the microphone and the speakers for 30 s', async () => {
    const { watcher, clock, recorder, stopped, settle, t } = await recordingAZoomCall()

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS - 1)
    await settle()
    expect(recorder.state.status).toBe('recording')

    clock.advance(1)
    await settle()
    expect(recorder.state.status).toBe('idle')
    expect(t.engine.listMeetings()[0].stage).not.toBe('recording')
    expect(stopped).toEqual([{ bundleId: ZOOM.bundleId, name: 'Zoom' }])
  })

  test('a muted call (microphone off, sound still playing) goes on; ten minutes without microphone end it', async () => {
    const { watcher, clock, recorder, settle } = await recordingAZoomCall()

    watcher.report([], [ZOOM])
    clock.advance(CALL_ENDED_WITHOUT_MICROPHONE_AFTER_MS - 1)
    await settle()
    expect(recorder.state.status).toBe('recording')

    clock.advance(1)
    await settle()
    expect(recorder.state.status).toBe('idle')
  })

  test('sound stopping late in a mute ends the call 30 s later, within the ten minutes', async () => {
    const { watcher, clock, recorder, settle } = await recordingAZoomCall()

    watcher.report([], [ZOOM])
    clock.advance(60_000)
    watcher.report([], [])
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()

    expect(recorder.state.status).toBe('idle')
  })

  test('the microphone coming back within 30 s keeps the Meeting going', async () => {
    const { watcher, clock, recorder, settle } = await recordingAZoomCall()

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS - 1)
    watcher.report([ZOOM])
    clock.advance(CALL_ENDED_AFTER_MS * 10)
    await settle()

    expect(recorder.state.status).toBe('recording')
  })

  test('other apps starting and stopping sound do not push the end of a quiet call back', async () => {
    const { watcher, clock, recorder, settle } = await recordingAZoomCall()

    watcher.report([])
    clock.advance(20_000)
    watcher.report([], [CHROME])
    clock.advance(5_000)
    watcher.report([], [])
    clock.advance(CALL_ENDED_AFTER_MS - 25_000)
    await settle()

    expect(recorder.state.status).toBe('idle')
  })

  test('waits for every call in the Meeting to end', async () => {
    const { watcher, clock, recorder, settle, stopped } = await recordingAZoomCall()
    watcher.report([ZOOM, TEAMS])

    watcher.report([TEAMS])
    clock.advance(CALL_ENDED_AFTER_MS * 2)
    await settle()
    expect(recorder.state.status).toBe('recording')

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()
    expect(recorder.state.status).toBe('idle')
    expect(stopped.map((call) => call.bundleId)).toEqual([TEAMS.bundleId])
  })

  test('applies to a Meeting started by hand during a call', async () => {
    const { watcher, clock, recorder, settle, offers } = await setUp()
    watcher.report([ZOOM])
    offers[0].answer.dismiss()
    await recorder.toggle()

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()

    expect(recorder.state.status).toBe('idle')
  })

  test('applies to a muted call (sound still playing) when the Meeting is started by hand', async () => {
    const { watcher, clock, recorder, settle, offers } = await setUp()
    watcher.report([ZOOM])
    offers[0].answer.dismiss()
    watcher.report([], [ZOOM])
    await recorder.toggle()

    watcher.report([], [])
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()

    expect(recorder.state.status).toBe('idle')
  })

  test('never stops a Meeting with no call in it, even if a call app plays sound', async () => {
    const { watcher, clock, recorder, settle } = await setUp()
    await recorder.toggle()

    watcher.report([], [TEAMS])
    clock.advance(CALL_ENDED_AFTER_MS)
    watcher.report([], [])
    clock.advance(CALL_ENDED_WITHOUT_MICROPHONE_AFTER_MS)
    await settle()

    expect(recorder.state.status).toBe('recording')
  })

  test('a call that ended just before the Meeting started is not part of it', async () => {
    const { watcher, clock, recorder, settle, offers } = await setUp()
    watcher.report([ZOOM])
    offers[0].answer.dismiss()
    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS - 5_000)

    await recorder.toggle()
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()

    expect(recorder.state.status).toBe('recording')
  })

  test('does nothing when turned off', async () => {
    const { watcher, clock, recorder, settle, stopped } = await recordingAZoomCall({
      stopWhenCallEnds: false
    })

    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS * 2)
    await settle()

    expect(recorder.state.status).toBe('recording')
    expect(stopped).toEqual([])
  })

  test('a Meeting the User stopped during the 30 s is not stopped again', async () => {
    const { watcher, clock, recorder, settle, stopped, t } = await recordingAZoomCall()

    watcher.report([])
    clock.advance(10_000)
    await recorder.toggle()
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()

    expect(stopped).toEqual([])
    expect(t.engine.listMeetings()).toHaveLength(1)
  })

  test('with offers off, the helper runs only while a Meeting records', async () => {
    const { watcher, recorder, clock, settle, offers, stopped } = await setUp({
      offerToRecordCalls: false
    })
    expect(watcher.running).toBe(false)

    await recorder.toggle()
    expect(watcher.running).toBe(true)
    // The helper reports a call already on when it starts.
    watcher.report([ZOOM])
    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS)
    await settle()

    expect(offers).toEqual([])
    expect(stopped.map((call) => call.bundleId)).toEqual([ZOOM.bundleId])
    expect(recorder.state.status).toBe('idle')
    expect(watcher.running).toBe(false)
  })
})

describe('Settings', () => {
  test('turning offers off takes the offer away and stops the helper', async () => {
    const { watcher, settings, detection, openOffers } = await setUp({ stopWhenCallEnds: false })
    watcher.report([ZOOM])

    settings.offerToRecordCalls = false
    detection.settingsChanged()

    expect(openOffers()).toEqual([])
    expect(watcher.running).toBe(false)
    expect(detection.status.watcher).toEqual({ state: 'off' })
    expect(detection.status.recentMicrophoneApps).toEqual([])
  })

  test('turning offers on starts the helper', async () => {
    const { watcher, settings, detection } = await setUp({
      offerToRecordCalls: false,
      stopWhenCallEnds: false
    })

    settings.offerToRecordCalls = true
    detection.settingsChanged()

    expect(watcher.running).toBe(true)
  })

  test('an app taken off the list stops counting, without stopping the Meeting', async () => {
    const { watcher, settings, detection, recorder, clock, settle, offers, openOffers } =
      await setUp()
    watcher.report([ZOOM])

    settings.callApps = settings.callApps.filter((app) => app !== ZOOM.bundleId)
    detection.settingsChanged()
    expect(openOffers()).toEqual([])

    await recorder.toggle()
    watcher.report([])
    clock.advance(CALL_ENDED_AFTER_MS * 2)
    watcher.report([ZOOM])
    await settle()
    expect(recorder.state.status).toBe('recording')
    expect(offers).toHaveLength(1)
  })
})

describe('when the helper fails', () => {
  test('forgets the calls without stopping the Meeting, and saving Settings starts it again', async () => {
    const { watcher, clock, recorder, settle, detection, offers } = await setUp()
    watcher.report([ZOOM])
    offers[0].answer.accept()
    await settle()

    watcher.fail('The call detector stopped unexpectedly (exit code 3).')
    clock.advance(CALL_ENDED_AFTER_MS * 2)
    await settle()

    expect(recorder.state.status).toBe('recording')
    expect(detection.status.watcher).toEqual({
      state: 'failed',
      reason: 'The call detector stopped unexpectedly (exit code 3).'
    })

    detection.settingsChanged()
    expect(watcher.status).toEqual({ state: 'running' })
    expect(watcher.starts).toBe(2)
  })

  test('closing the app stops the helper', async () => {
    const { watcher, detection } = await setUp()

    await detection.dispose()

    expect(watcher.running).toBe(false)
  })
})
