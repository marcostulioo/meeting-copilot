import { knownCallApp, sameBundleId, type Settings } from '../engine'
import type { CallDetectionStatus } from '../shared/ipc'
import type { AudioApp, AudioUse, CallWatcher, CallWatcherStatus } from './call-watcher'
import { systemClock, type Clock, type Recorder, type RecorderState } from './recorder'

export type { CallDetectionStatus } from '../shared/ipc'

export type CallSettings = Pick<Settings, 'offerToRecordCalls' | 'stopWhenCallEnds' | 'callApps'>

/** A call app on a call: what the offer and the stop notification name. */
export type Call = AudioApp

/** How long a browser must keep the microphone before it counts as a call. */
export const BROWSER_CALL_AFTER_MS = 20_000
/** A call has ended once its app has used neither the microphone nor the speakers for this long. */
export const CALL_ENDED_AFTER_MS = 30_000
/**
 * A call has also ended once its app has left the microphone this long, even if it still plays
 * sound: some apps keep their audio output running after the call.
 */
export const CALL_ENDED_WITHOUT_MICROPHONE_AFTER_MS = 10 * 60_000
/** How many apps that used the microphone are remembered for Settings. */
const RECENT_APPS = 8

/** An offer on screen: closing it takes it away. */
export interface ShownOffer {
  close(): void
}

/** What the User can answer to an offer. */
export interface OfferAnswer {
  /** Record: starts a Meeting, if the call is still on and nothing is recording. */
  accept(): void
  /** Not now: no more offers for this call. */
  dismiss(): void
}

export interface CallDetectionOptions {
  /** Read at the start and again on `settingsChanged`. */
  settings(): CallSettings
  recorder: Pick<Recorder, 'state' | 'subscribe' | 'toggle' | 'stopMeeting'>
  /** Makes the watcher (the helper process), which reports through these handlers. */
  createWatcher(handlers: {
    onAudio(use: AudioUse): void
    onStatus(status: CallWatcherStatus): void
  }): Pick<CallWatcher, 'status' | 'start' | 'stop'>
  clock?: Clock
  /** Shows the offer to record `call` (a notification). */
  offer(call: Call, answer: OfferAnswer): ShownOffer
  /** Says that the Meeting stopped because `call` ended. */
  stoppedBecauseCallEnded(call: Call): void
}

export interface CallDetection {
  readonly status: CallDetectionStatus
  /** Settings changed: starts or stops the watcher and applies the new call apps. */
  settingsChanged(): void
  /** Stops the watcher (it exits when its stdin closes) and every timer. */
  dispose(): Promise<void>
}

/**
 * A call app's call, from when it opens the microphone until it has been quiet long enough
 * (`CALL_ENDED_AFTER_MS`). Pausing the microphone (mute) inside that time is the same call.
 */
interface CallSession {
  call: Call
  browser: boolean
  input: boolean
  output: boolean
  /** Counted as a call: at once for a call app, after `BROWSER_CALL_AFTER_MS` for a browser. */
  detected: boolean
  /** The offer was made (or skipped because a Meeting was recording): never made twice. */
  offered: boolean
  /** Since when the app has been off the microphone; undefined while on it. */
  inputOffSince: number | undefined
  /** Since when the app has used neither the microphone nor the speakers. */
  silentSince: number | undefined
  cancelDetection(): void
  cancelEnd(): void
}

const noop = (): void => {}

/**
 * Offers to record when a call app starts using the microphone, and stops a Meeting that
 * recorded a call once the call ends. It never starts a Meeting on its own: only the User's
 * answer to the offer does. The watcher (a native helper) runs only while it is needed: always
 * while offers are on, and during a Meeting while only stopping is on.
 *
 * Rules:
 * - A call app opening the microphone is a call at once; a browser only after
 *   `BROWSER_CALL_AFTER_MS`, since voice search or dictation use the microphone too.
 * - One offer per call, only while nothing records; it goes away when a Meeting starts any way
 *   (menu bar, shortcut) or the call ends. "Not now" means no more offers for this call.
 * - A Meeting recording while a call is on (offered or started by hand) is stopped once every
 *   call in it ended: no microphone or speakers for `CALL_ENDED_AFTER_MS`, or no microphone for
 *   `CALL_ENDED_WITHOUT_MICROPHONE_AFTER_MS`. A Meeting with no call in it (in person) never is.
 */
export function createCallDetection({
  settings: readSettings,
  recorder,
  createWatcher,
  clock = systemClock,
  offer,
  stoppedBecauseCallEnded
}: CallDetectionOptions): CallDetection {
  let settings = readSettings()
  const sessions = new Map<string, CallSession>()
  /** Calls the recording Meeting has recorded, by session key. */
  const meetingCalls = new Set<string>()
  let recordingMeetingId: string | undefined
  /** The offer on screen; compared by identity, so an old offer's answer never counts. */
  let pending: { key: string; shown: ShownOffer } | undefined
  let recentMicrophoneApps: AudioApp[] = []
  let disposed = false

  const keyOf = (bundleId: string): string => bundleId.toLowerCase()
  const isCallApp = (bundleId: string): boolean =>
    settings.callApps.some((app) => sameBundleId(app, bundleId))

  const watcher = createWatcher({
    onAudio: audioChanged,
    onStatus(status) {
      // A watcher that stopped (or died) says nothing more: forget every call without
      // stopping anything, since no call was seen ending.
      if (status.state !== 'running' && status.state !== 'starting') forgetCalls()
    }
  })

  const recording = (state: RecorderState): boolean =>
    state.status === 'recording' || state.status === 'starting'

  function watcherNeeded(): boolean {
    return (
      !disposed &&
      (settings.offerToRecordCalls || (settings.stopWhenCallEnds && recording(recorder.state)))
    )
  }

  let watcherWanted = false
  /**
   * Starts the watcher when it becomes needed and stops it when it no longer is. `retry` starts
   * it even if it was already wanted: saving Settings is how the User restarts one that failed.
   */
  function updateWatcher(retry = false): void {
    const wanted = watcherNeeded()
    if (wanted && (retry || !watcherWanted)) watcher.start()
    else if (!wanted && watcherWanted) void watcher.stop()
    watcherWanted = wanted
  }

  function withdrawOffer(): void {
    pending?.shown.close()
    pending = undefined
  }

  /** Forgets a session and its timers, and takes its offer away; ends nothing. */
  function dropSession(key: string): void {
    const session = sessions.get(key)
    if (!session) return
    session.cancelDetection()
    session.cancelEnd()
    sessions.delete(key)
    if (pending?.key === key) withdrawOffer()
  }

  function forgetCalls(): void {
    for (const key of [...sessions.keys()]) dropSession(key)
    withdrawOffer()
    meetingCalls.clear()
  }

  /**
   * Offers the first call not offered yet, if nothing records and no other offer is up: one
   * offer at a time, so a call that started meanwhile waits for the one on screen.
   */
  function offerNext(): void {
    if (pending || recorder.state.status !== 'idle' || !settings.offerToRecordCalls) return
    const next = [...sessions].find(([, s]) => s.detected && !s.offered && s.input)
    if (!next) return
    const [key, session] = next
    session.offered = true
    const answer: OfferAnswer = {
      accept() {
        if (pending !== shown) return
        withdrawOffer()
        if (recorder.state.status === 'idle') void recorder.toggle()
      },
      dismiss() {
        if (pending !== shown) return
        pending = undefined
        offerNext()
      }
    }
    const shown = { key, shown: offer(session.call, answer) }
    pending = shown
  }

  /** The session now counts as a call: offered, or added to the recording Meeting. */
  function detect(key: string, session: CallSession): void {
    session.detected = true
    if (recordingMeetingId !== undefined) {
      meetingCalls.add(key)
      session.offered = true
    } else offerNext()
  }

  function endSession(key: string): void {
    const session = sessions.get(key)
    if (!session) return
    dropSession(key)
    offerNext()
    if (!meetingCalls.delete(key) || meetingCalls.size > 0) return
    // The last call the Meeting recorded has ended.
    if (settings.stopWhenCallEnds && recordingMeetingId !== undefined) {
      const meetingId = recordingMeetingId
      void recorder.stopMeeting(meetingId).then(
        () => stoppedBecauseCallEnded(session.call),
        () => {}
      )
    }
  }

  /** Schedules the end of a session that is quiet, or keeps one that is not. */
  function scheduleEnd(key: string, session: CallSession): void {
    session.cancelEnd()
    session.cancelEnd = noop
    if (session.input || session.inputOffSince === undefined) return
    // Deadlines from when the app went quiet, so other apps' audio changes never push them back.
    let endsAt = session.inputOffSince + CALL_ENDED_WITHOUT_MICROPHONE_AFTER_MS
    if (session.silentSince !== undefined) {
      endsAt = Math.min(endsAt, session.silentSince + CALL_ENDED_AFTER_MS)
    }
    session.cancelEnd = clock.after(Math.max(0, endsAt - clock.now()), () => endSession(key))
  }

  function audioChanged(use: AudioUse): void {
    if (disposed) return
    rememberMicrophoneApps(use.input)
    const input = new Map(use.input.map((app) => [keyOf(app.bundleId), app]))
    const output = new Set(use.output.map((app) => keyOf(app.bundleId)))

    // A call app opening the microphone starts a call (unless one is still on).
    for (const [key, app] of input) {
      if (sessions.has(key) || !isCallApp(app.bundleId)) continue
      const known = knownCallApp(app.bundleId)
      sessions.set(key, {
        call: { bundleId: app.bundleId, name: known?.name ?? app.name },
        browser: known?.browser ?? false,
        input: false,
        output: false,
        detected: false,
        offered: false,
        inputOffSince: undefined,
        silentSince: undefined,
        cancelDetection: noop,
        cancelEnd: noop
      })
    }

    for (const [key, session] of sessions) {
      const nowInput = input.has(key)
      const inputStarted = nowInput && !session.input
      const inputStopped = !nowInput && session.input
      const nowOutput = output.has(key)
      const wasSilent = !session.input && !session.output
      session.input = nowInput
      session.output = nowOutput
      if (inputStopped) session.inputOffSince = clock.now()
      if (inputStarted) session.inputOffSince = undefined
      if (nowInput || nowOutput) session.silentSince = undefined
      else if (!wasSilent) session.silentSince = clock.now()

      if (!session.detected) {
        if (inputStarted && !session.browser) detect(key, session)
        else if (inputStarted) {
          session.cancelDetection = clock.after(BROWSER_CALL_AFTER_MS, () => {
            session.cancelDetection = noop
            if (sessions.get(key) === session && session.input) detect(key, session)
          })
        } else if (inputStopped) {
          session.cancelDetection()
          session.cancelDetection = noop
        }
      }
      scheduleEnd(key, session)
    }
  }

  function rememberMicrophoneApps(apps: AudioApp[]): void {
    const seen = apps.filter(
      (app) => !recentMicrophoneApps.some((recent) => sameBundleId(recent.bundleId, app.bundleId))
    )
    if (seen.length === 0) return
    recentMicrophoneApps = [...seen, ...recentMicrophoneApps].slice(0, RECENT_APPS)
  }

  let lastStatus: RecorderState['status'] | undefined
  function recorderChanged(state: RecorderState): void {
    // The recorder also reports every second while recording, for its elapsed time.
    if (state.status === lastStatus) return
    lastStatus = state.status
    if (state.status !== 'idle') withdrawOffer()
    // Back to idle (a Meeting stopped, or failed to start): a call left waiting is offered.
    else offerNext()
    if (state.status === 'recording' && recordingMeetingId !== state.meetingId) {
      recordingMeetingId = state.meetingId
      meetingCalls.clear()
      // A call on now (microphone or, muted, speakers) is part of this Meeting; one that just
      // ended isn't.
      for (const [key, session] of sessions) {
        if (session.detected && (session.input || session.output)) {
          meetingCalls.add(key)
          session.offered = true
        }
      }
    } else if (state.status !== 'recording') {
      recordingMeetingId = undefined
      meetingCalls.clear()
    }
    updateWatcher()
  }

  const unsubscribe = recorder.subscribe(recorderChanged)
  recorderChanged(recorder.state)

  return {
    get status() {
      return { watcher: watcher.status, recentMicrophoneApps }
    },
    settingsChanged() {
      settings = readSettings()
      if (!settings.offerToRecordCalls) withdrawOffer()
      // Apps no longer in the list stop counting, without ending (or stopping) anything.
      for (const [key, session] of sessions) {
        if (isCallApp(session.call.bundleId)) continue
        dropSession(key)
        meetingCalls.delete(key)
      }
      updateWatcher(true)
      offerNext()
      if (!watcherNeeded()) recentMicrophoneApps = []
    },
    async dispose() {
      disposed = true
      unsubscribe()
      forgetCalls()
      await watcher.stop()
    }
  }
}
