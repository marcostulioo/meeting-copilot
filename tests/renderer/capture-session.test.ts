import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Channel } from '../../src/engine/types'
import {
  startCapture,
  type CaptureEnvironment,
  type MediaStreamLike,
  type MediaTrackLike
} from '../../src/renderer/src/capture/capture-session'
import type { CaptureReport } from '../../src/shared/capture'

class FakeTrack implements MediaTrackLike {
  stopped = false
  private readonly endedListeners: (() => void)[] = []

  constructor(
    readonly kind: 'audio' | 'video',
    public readyState: 'live' | 'ended' = 'live'
  ) {}

  stop(): void {
    this.stopped = true
  }

  addEventListener(_type: 'ended', listener: () => void): void {
    this.endedListeners.push(listener)
  }

  /** What Chromium does when macOS takes the capture away. */
  end(): void {
    this.readyState = 'ended'
    for (const listener of this.endedListeners) listener()
  }
}

const streamOf = (...tracks: FakeTrack[]): MediaStreamLike => ({
  getAudioTracks: () => tracks.filter((track) => track.kind === 'audio'),
  getVideoTracks: () => tracks.filter((track) => track.kind === 'video')
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A permission refusal, as getUserMedia and getDisplayMedia reject with it. */
const notAllowed = (): DOMException => new DOMException('Permission denied', 'NotAllowedError')

class FakeEnvironment implements CaptureEnvironment {
  readonly microphone = deferred<MediaStreamLike>()
  readonly system = deferred<MediaStreamLike>()
  readonly opened: Channel[] = []
  readonly connected: { channel: Channel; track: MediaTrackLike }[] = []
  readonly reports: CaptureReport[] = []
  connectFailure: Error | undefined
  prepareFailure: Error | undefined
  prepared = false

  async prepare(): Promise<void> {
    if (this.prepareFailure) throw this.prepareFailure
    this.prepared = true
  }

  openMicrophone(): Promise<MediaStreamLike> {
    this.opened.push('microphone')
    return this.microphone.promise
  }

  openSystemAudio(): Promise<MediaStreamLike> {
    this.opened.push('system')
    return this.system.promise
  }

  async connect(channel: Channel, track: MediaTrackLike): Promise<void> {
    if (this.connectFailure) throw this.connectFailure
    this.connected.push({ channel, track })
  }

  report(report: CaptureReport): void {
    this.reports.push(report)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('the capture renderer', () => {
  test('opens both Channels at once, so a stuck one does not hold up the other', async () => {
    const env = new FakeEnvironment()

    const capture = startCapture(env)
    await vi.advanceTimersByTimeAsync(0)

    expect(env.opened).toEqual(['microphone', 'system'])
    env.microphone.resolve(streamOf(new FakeTrack('audio')))
    env.system.resolve(streamOf(new FakeTrack('audio')))
    await capture
  })

  test('connects each Channel’s audio track and reports it open', async () => {
    const env = new FakeEnvironment()
    const mic = new FakeTrack('audio')
    const loopback = new FakeTrack('audio')

    const capture = startCapture(env)
    env.system.resolve(streamOf(loopback))
    env.microphone.resolve(streamOf(mic))
    await capture

    expect(env.connected).toEqual(
      expect.arrayContaining([
        { channel: 'microphone', track: mic },
        { channel: 'system', track: loopback }
      ])
    )
    expect(env.reports).toEqual(
      expect.arrayContaining([
        { type: 'opened', channel: 'microphone' },
        { type: 'opened', channel: 'system' }
      ])
    )
  })

  test('stops the video track that comes with the system audio grant', async () => {
    const env = new FakeEnvironment()
    const video = new FakeTrack('video')

    const capture = startCapture(env)
    env.microphone.resolve(streamOf(new FakeTrack('audio')))
    env.system.resolve(streamOf(new FakeTrack('audio'), video))
    await capture

    expect(video.stopped).toBe(true)
  })

  test('reports a Channel still waiting after 5 seconds, most likely on a permission prompt', async () => {
    const env = new FakeEnvironment()

    const capture = startCapture(env)
    env.microphone.resolve(streamOf(new FakeTrack('audio')))
    await vi.advanceTimersByTimeAsync(5_000)

    expect(env.reports).toEqual([
      { type: 'opened', channel: 'microphone' },
      { type: 'pending', channel: 'system' }
    ])

    env.system.resolve(streamOf(new FakeTrack('audio')))
    await capture
    expect(env.reports.at(-1)).toEqual({ type: 'opened', channel: 'system' })
  })

  test('reports a refused Channel as denied and any other failure with its reason', async () => {
    const env = new FakeEnvironment()

    const capture = startCapture(env)
    env.microphone.reject(notAllowed())
    env.system.reject(new Error('Could not start audio source'))
    await capture

    expect(env.reports).toEqual(
      expect.arrayContaining([
        { type: 'denied', channel: 'microphone' },
        { type: 'failed', channel: 'system', message: 'Could not start audio source' }
      ])
    )
    await vi.advanceTimersByTimeAsync(10_000)
    expect(env.reports).toHaveLength(2)
  })

  test('reports a Channel whose stream has no audio track as failed', async () => {
    const env = new FakeEnvironment()

    const capture = startCapture(env)
    env.microphone.resolve(streamOf(new FakeTrack('audio')))
    env.system.resolve(streamOf(new FakeTrack('video')))
    await capture

    expect(env.reports).toContainEqual({
      type: 'failed',
      channel: 'system',
      message: 'No audio track came with it'
    })
  })

  test('reports a Channel that could not be connected to its worklet as failed', async () => {
    const env = new FakeEnvironment()
    env.connectFailure = new Error('worklet failed to load')

    const capture = startCapture(env)
    env.microphone.resolve(streamOf(new FakeTrack('audio')))
    env.system.reject('blocked')
    await capture

    expect(env.reports).toHaveLength(2)
    expect(env.reports).toEqual(
      expect.arrayContaining([
        { type: 'failed', channel: 'system', message: 'blocked' },
        { type: 'failed', channel: 'microphone', message: 'worklet failed to load' }
      ])
    )
  })

  test('reports a track that ends while recording, or arrives already ended', async () => {
    const env = new FakeEnvironment()
    const mic = new FakeTrack('audio')
    // What macOS hands over when System Audio Recording is not allowed.
    const loopback = new FakeTrack('audio', 'ended')

    const capture = startCapture(env)
    env.microphone.resolve(streamOf(mic))
    env.system.resolve(streamOf(loopback))
    await capture
    mic.end()

    expect(env.reports).toEqual(
      expect.arrayContaining([
        { type: 'ended', channel: 'system' },
        { type: 'ended', channel: 'microphone' }
      ])
    )
  })

  test('prepares the audio graph before opening the Channels', async () => {
    const env = new FakeEnvironment()

    const capture = startCapture(env)
    await vi.advanceTimersByTimeAsync(0)

    expect(env.prepared).toBe(true)
    env.microphone.resolve(streamOf(new FakeTrack('audio')))
    env.system.resolve(streamOf(new FakeTrack('audio')))
    await capture
  })

  test('reports both Channels as failed when the audio graph cannot be prepared', async () => {
    const env = new FakeEnvironment()
    env.prepareFailure = new Error('worklet module failed to load')

    await startCapture(env)

    expect(env.opened).toEqual([])
    expect(env.reports).toEqual([
      { type: 'failed', channel: 'microphone', message: 'worklet module failed to load' },
      { type: 'failed', channel: 'system', message: 'worklet module failed to load' }
    ])
  })

  test('stops every track when stopped', async () => {
    const env = new FakeEnvironment()
    const mic = new FakeTrack('audio')
    const loopback = new FakeTrack('audio')

    const capture = startCapture(env)
    env.microphone.resolve(streamOf(mic))
    env.system.resolve(streamOf(loopback))
    ;(await capture).stop()

    expect([mic.stopped, loopback.stopped]).toEqual([true, true])
  })
})
