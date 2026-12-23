import type { Channel, MeetingEngine } from '../engine'
import type { CaptureReport } from '../shared/capture'
import { warningFor, type Warning, type WarningKind } from './warnings'

export type { Warning, WarningKind } from './warnings'

/** Wall-clock time and a repeating timer, injected so tests can move time by hand. */
export interface Clock {
  now(): number
  /** Runs `run` every `everyMs` until the returned function is called. */
  every(everyMs: number, run: () => void): () => void
}

export const systemClock: Clock = {
  now: () => Date.now(),
  every(everyMs, run) {
    const timer = setInterval(run, everyMs)
    return () => clearInterval(timer)
  }
}

/** The hidden capture window: opened while recording, destroyed on stop. */
export interface Capture {
  open(): void
  close(): void
}

export type RecorderState =
  | { status: 'idle' }
  | { status: 'starting' }
  | { status: 'recording'; meetingId: string; startedAt: number; warnings: Warning[] }
  | { status: 'stopping'; meetingId: string }

export interface RecorderOptions {
  engine: Pick<MeetingEngine, 'startMeeting' | 'appendAudio' | 'stopMeeting' | 'subscribe'>
  capture: Capture
  clock?: Clock
  /** Called once when a warning that is not soft is raised, e.g. to show a notification. */
  notify?: (warning: Warning) => void
  /** How long neither Channel may deliver a frame before the "no audio" warning. */
  noAudioAfterMs?: number
}

/** How often subscribers hear from a recording Meeting, so its elapsed time stays current. */
const TICK_MS = 1_000

export interface Recorder {
  readonly state: RecorderState
  /** Starts a Meeting when idle, stops it when recording; ignored while starting or stopping. */
  toggle(): Promise<void>
  /** A 16 kHz mono frame from the capture; dropped unless a Meeting is recording. */
  appendFrame(channel: Channel, samples: Int16Array): void
  /** What the capture renderer found while opening a Channel; ignored unless recording. */
  reportCapture(report: CaptureReport): void
  subscribe(listener: (state: RecorderState) => void): () => void
  dispose(): void
}

/**
 * Drives one live Meeting at a time for the menu bar: starts and stops it in the engine, opens
 * and closes the capture, feeds the engine the captured frames, and gathers what the User must
 * know about the capture as warnings.
 */
export function createRecorder({
  engine,
  capture,
  clock = systemClock,
  notify = () => {},
  noAudioAfterMs = 5_000
}: RecorderOptions): Recorder {
  let state: RecorderState = { status: 'idle' }
  /** Since when the recording waits for a frame: its start, a Channel opening or the last frame. */
  let awaitingAudioSince = 0
  let stopTicking = (): void => {}
  const listeners = new Set<(state: RecorderState) => void>()
  const setState = (next: RecorderState): void => {
    state = next
    for (const listener of listeners) listener(state)
  }

  const hasWarning = (kind: WarningKind, channel: Channel | null): boolean =>
    state.status === 'recording' &&
    state.warnings.some((w) => w.kind === kind && w.channel === channel)

  function raise(warning: Warning): void {
    if (state.status !== 'recording' || hasWarning(warning.kind, warning.channel)) return
    setState({ ...state, warnings: [...state.warnings, warning] })
    if (!warning.soft) notify(warning)
  }

  function clear(kind: WarningKind, channel: Channel | null): void {
    if (state.status !== 'recording' || !hasWarning(kind, channel)) return
    const warnings = state.warnings.filter((w) => !(w.kind === kind && w.channel === channel))
    setState({ ...state, warnings })
  }

  const unsubscribe = engine.subscribe((event) => {
    if (
      state.status !== 'recording' ||
      !('meetingId' in event) ||
      event.meetingId !== state.meetingId
    )
      return
    if (event.type === 'channel-silent') raise(warningFor('channel-silent', event.channel))
    // The Meeting stopped or was deleted by something other than this recorder.
    const ended =
      event.type === 'meeting-deleted' ||
      (event.type === 'meeting-stage-changed' && event.stage !== 'recording')
    if (ended) {
      endCapture()
      setState({ status: 'idle' })
    }
  })

  function endCapture(): void {
    stopTicking()
    capture.close()
  }

  async function start(): Promise<void> {
    setState({ status: 'starting' })
    let meeting
    try {
      meeting = await engine.startMeeting()
    } catch (error) {
      setState({ status: 'idle' })
      notify(
        warningFor('recorder-failed', null, `Couldn't start the Meeting: ${errorMessage(error)}`)
      )
      return
    }
    awaitingAudioSince = clock.now()
    setState({ status: 'recording', meetingId: meeting.id, startedAt: awaitingAudioSince, warnings: [] })
    stopTicking = clock.every(TICK_MS, tick)
    capture.open()
  }

  // Both Channels going quiet at once advances no audio time, so the engine can't see it.
  function tick(): void {
    if (state.status !== 'recording') return
    if (clock.now() - awaitingAudioSince >= noAudioAfterMs) raise(warningFor('no-audio', null))
    setState({ ...state })
  }

  async function stop(meetingId: string): Promise<void> {
    setState({ status: 'stopping', meetingId })
    endCapture()
    try {
      await engine.stopMeeting(meetingId)
    } catch (error) {
      notify(
        warningFor('recorder-failed', null, `Couldn't stop the Meeting: ${errorMessage(error)}`)
      )
    }
    setState({ status: 'idle' })
  }

  return {
    get state() {
      return state
    },
    async toggle() {
      if (state.status === 'idle') await start()
      else if (state.status === 'recording') await stop(state.meetingId)
    },
    appendFrame(channel, samples) {
      if (state.status !== 'recording') return
      engine.appendAudio(state.meetingId, channel, samples)
      awaitingAudioSince = clock.now()
      clear('no-audio', null)
      if (samples.some((sample) => sample !== 0)) clear('channel-silent', channel)
    },
    reportCapture(report) {
      const { channel } = report
      if (report.type === 'pending') return raise(warningFor('permission-pending', channel))
      clear('permission-pending', channel)
      // A Channel that just opened gets the full wait to deliver its first frames.
      if (report.type === 'opened') awaitingAudioSince = clock.now()
      if (report.type === 'denied' || report.type === 'ended') {
        raise(warningFor('permission-missing', channel))
      } else if (report.type === 'failed') {
        raise(warningFor('capture-failed', channel, report.message))
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose() {
      unsubscribe()
      endCapture()
      listeners.clear()
    }
  }
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)
