import type { Channel, MeetingEngine } from '../engine'
import type { CaptureReport } from '../shared/capture'
import { warningFor, type Warning, type WarningKind } from './warnings'

export type { Warning, WarningKind } from './warnings'

/** Wall-clock time and timers, injected so tests can move time by hand. */
export interface Clock {
  now(): number
  /** Runs `run` every `everyMs` until the returned function is called. */
  every(everyMs: number, run: () => void): () => void
  /** Runs `run` once after `afterMs`, unless the returned function is called first. */
  after(afterMs: number, run: () => void): () => void
}

export const systemClock: Clock = {
  now: () => Date.now(),
  every(everyMs, run) {
    const timer = setInterval(run, everyMs)
    return () => clearInterval(timer)
  },
  after(afterMs, run) {
    const timer = setTimeout(run, afterMs)
    return () => clearTimeout(timer)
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
  engine: Pick<
    MeetingEngine,
    'startMeeting' | 'appendAudio' | 'stopMeeting' | 'markMoment' | 'subscribe'
  >
  capture: Capture
  clock?: Clock
  /** Called once when a warning that is not soft is raised, e.g. to show a notification. */
  notify?: (warning: Warning) => void
}

const CHANNELS: Channel[] = ['microphone', 'system']
/** How long neither Channel may deliver a frame before the Channel silent warning for both. */
const ALL_SILENT_AFTER_MS = 5_000

/** How often subscribers hear from a recording Meeting, so its elapsed time stays current. */
const TICK_MS = 1_000

export interface Recorder {
  readonly state: RecorderState
  /** Starts a Meeting when idle, stops it when recording; ignored while starting or stopping. */
  toggle(): Promise<void>
  /**
   * Stops this Meeting, e.g. from the Provisional Transcript window's stop button: as `toggle` would
   * when it is the one recording (capture closed first, then the engine), so the menu bar
   * follows; nothing when it is already stopping it; otherwise the engine is asked directly
   * and its refusal is thrown. Never starts one.
   */
  stopMeeting(meetingId: string): Promise<void>
  /**
   * Marks the current moment of the Meeting being recorded (the Mark moment shortcut); nothing
   * when none is. A mark the engine refuses (the Meeting just stopped) is dropped.
   */
  markMoment(): void
  /** A 16 kHz mono frame from the capture; dropped unless a Meeting is recording. */
  appendFrame(channel: Channel, samples: Int16Array): void
  /** What the capture renderer found while opening a Channel; ignored unless recording. */
  reportCapture(report: CaptureReport): void
  /** The whole capture stopped (e.g. its window crashed): warns on both Channels. */
  captureFailed(message: string): void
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
  notify = () => {}
}: RecorderOptions): Recorder {
  let state: RecorderState = { status: 'idle' }
  /**
   * Since when the Meeting waits for a frame: a Channel opening or the last frame. Undefined
   * until a Channel opens; until then a slow Channel is the capture page's pending report.
   */
  let awaitingAudioSince: number | undefined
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
    // A Channel already known to be broken is silent for that reason; one warning is enough.
    if (event.type === 'channel-silent' && !isBroken(event.channel)) {
      raise(warningFor('channel-silent', event.channel))
    }
    // The Meeting stopped or was deleted by something other than this recorder.
    const ended =
      event.type === 'meeting-deleted' ||
      (event.type === 'meeting-stage-changed' && event.stage !== 'recording')
    if (ended) {
      // Idle first, so nothing the closing capture reports can raise a warning.
      setState({ status: 'idle' })
      endCapture()
    }
  })

  const BROKEN: WarningKind[] = ['permission-missing', 'channel-ended', 'capture-failed']
  const isBroken = (channel: Channel): boolean => BROKEN.some((kind) => hasWarning(kind, channel))

  function captureFailed(message: string): void {
    for (const channel of CHANNELS) raise(warningFor('capture-failed', channel, message))
  }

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
        warningFor(
          'start-or-stop-failed',
          null,
          `Couldn't start the Meeting: ${errorMessage(error)}`
        )
      )
      return
    }
    awaitingAudioSince = undefined
    setState({ status: 'recording', meetingId: meeting.id, startedAt: clock.now(), warnings: [] })
    stopTicking = clock.every(TICK_MS, tick)
    try {
      capture.open()
    } catch (error) {
      // The Meeting goes on (the User can still stop it); the warning says why it is silent.
      captureFailed(errorMessage(error))
    }
  }

  // Both Channels going quiet at once advances no audio time, so the engine can't see it.
  function tick(): void {
    if (state.status !== 'recording') return
    if (
      awaitingAudioSince !== undefined &&
      clock.now() - awaitingAudioSince >= ALL_SILENT_AFTER_MS
    ) {
      raise(warningFor('all-channels-silent', null))
    }
    setState({ ...state })
  }

  async function stop(meetingId: string): Promise<void> {
    setState({ status: 'stopping', meetingId })
    endCapture()
    try {
      await engine.stopMeeting(meetingId)
    } catch (error) {
      notify(
        warningFor(
          'start-or-stop-failed',
          null,
          `Couldn't stop the Meeting: ${errorMessage(error)}`
        )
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
    async stopMeeting(meetingId) {
      const ours = 'meetingId' in state && state.meetingId === meetingId
      if (ours && state.status === 'recording') await stop(meetingId)
      // Already stopping it (e.g. from the menu bar): that stop is enough.
      else if (!ours) await engine.stopMeeting(meetingId)
    },
    markMoment() {
      if (state.status !== 'recording') return
      try {
        engine.markMoment(state.meetingId)
      } catch (error) {
        console.warn(`[recorder] the moment was not marked: ${errorMessage(error)}`)
      }
    },
    appendFrame(channel, samples) {
      if (state.status !== 'recording') return
      engine.appendAudio(state.meetingId, channel, samples)
      awaitingAudioSince = clock.now()
      clear('all-channels-silent', null)
      if (samples.some((sample) => sample !== 0)) clear('channel-silent', channel)
    },
    reportCapture(report) {
      const { channel } = report
      if (report.type === 'pending') return raise(warningFor('permission-pending', channel))
      clear('permission-pending', channel)
      // A Channel that just opened gets the full wait to deliver its first frames.
      if (report.type === 'opened') awaitingAudioSince = clock.now()
      if (report.type === 'denied') raise(warningFor('permission-missing', channel))
      else if (report.type === 'ended') raise(warningFor('channel-ended', channel))
      else if (report.type === 'failed')
        raise(warningFor('capture-failed', channel, report.message))
    },
    captureFailed,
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
