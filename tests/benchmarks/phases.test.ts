import { describe, expect, it } from 'vitest'
import { runPhases, type Phase } from '../../benchmarks/lib/phases'
import type { ProcessSample } from '../../benchmarks/lib/memory-report'

/**
 * Virtual time: sleeping queues a timer, and `drive` fires the timers in order whenever nothing
 * else is left to run, so tests run instantly and deterministically.
 */
function virtualTime(): {
  now: () => number
  sleep: (ms: number) => Promise<void>
  drive: <T>(promise: Promise<T>) => Promise<T>
} {
  let now = 0
  const timers: { at: number; fire: () => void }[] = []
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
  return {
    now: () => now,
    sleep: (ms) => new Promise((resolve) => timers.push({ at: now + ms, fire: resolve })),
    async drive(promise) {
      let settled = false
      promise.then(
        () => (settled = true),
        () => (settled = true)
      )
      for (;;) {
        await flush()
        if (settled) return promise
        timers.sort((a, b) => a.at - b.at)
        const next = timers.shift()
        if (!next) throw new Error('nothing left to run')
        now = next.at
        next.fire()
      }
    }
  }
}

const process = (rssBytes: number): ProcessSample => ({
  pid: 1,
  role: 'main',
  rssBytes,
  footprintBytes: rssBytes / 2
})

describe('runPhases', () => {
  it('samples every phase from its start until its work is done, tagged with its name', async () => {
    const time = virtualTime()
    let reading = 0
    const waitFor = (ms: number) => () => time.sleep(ms)
    const phases: Phase[] = [
      { name: 'idle', run: waitFor(2_500) },
      { name: 'recording', run: waitFor(1_000) }
    ]

    const result = await time.drive(
      runPhases(phases, {
        intervalMs: 1_000,
        now: time.now,
        sleep: time.sleep,
        sample: async () => [process(++reading)]
      })
    )

    expect(result.error).toBeUndefined()
    expect(result.failedPhase).toBeUndefined()
    expect(result.samples.map((sample) => sample.phase)).toEqual([
      'idle',
      'idle',
      'idle',
      'recording'
    ])
    expect(result.samples[0]).toEqual({ phase: 'idle', atMs: 0, processes: [process(1)] })
    expect(result.phases).toEqual([
      { name: 'idle', startedAtMs: 0, endedAtMs: 2_500 },
      { name: 'recording', startedAtMs: 2_500, endedAtMs: 3_500 }
    ])
  })

  it('takes at least one sample of a phase that ends at once', async () => {
    const time = virtualTime()
    const result = await time.drive(
      runPhases([{ name: 'instant', run: async () => {} }], {
        intervalMs: 1_000,
        now: time.now,
        sleep: time.sleep,
        sample: async () => [process(10)]
      })
    )
    expect(result.samples).toHaveLength(1)
  })

  it('stops at a failing phase and keeps what it measured until then', async () => {
    const time = virtualTime()
    const ran: string[] = []
    const result = await time.drive(
      runPhases(
        [
          { name: 'idle', run: async () => void ran.push('idle') },
          {
            name: 'recording',
            run: async () => {
              ran.push('recording')
              throw new Error('the Meeting did not start')
            }
          },
          { name: 'processing', run: async () => void ran.push('processing') }
        ],
        { intervalMs: 1_000, now: time.now, sleep: time.sleep, sample: async () => [process(1)] }
      )
    )

    expect(ran).toEqual(['idle', 'recording'])
    expect(result.error).toBe('recording: the Meeting did not start')
    expect(result.failedPhase).toBe('recording')
    expect(result.samples.map((sample) => sample.phase)).toEqual(['idle', 'recording'])
    expect(result.phases.map((phase) => phase.name)).toEqual(['idle', 'recording'])
  })

  it('reports a failing sampler as the phase error', async () => {
    const time = virtualTime()
    const result = await time.drive(
      runPhases([{ name: 'idle', run: () => time.sleep(5_000) }], {
        intervalMs: 1_000,
        now: time.now,
        sleep: time.sleep,
        sample: async () => {
          throw new Error('ps failed')
        }
      })
    )
    expect(result.error).toBe('idle: ps failed')
  })

  it('runs on the real clock by default', async () => {
    const result = await runPhases(
      [{ name: 'idle', run: () => new Promise((resolve) => setTimeout(resolve, 30)) }],
      { intervalMs: 10, sample: async () => [process(1)] }
    )
    expect(result.error).toBeUndefined()
    expect(result.samples.length).toBeGreaterThan(1)
    expect(result.phases[0].endedAtMs).toBeGreaterThanOrEqual(25)
  })

  it('reports a phase that throws something other than an Error', async () => {
    const time = virtualTime()
    const result = await time.drive(
      runPhases(
        [
          {
            name: 'idle',
            run: () => Promise.reject('afplay missing')
          }
        ],
        { intervalMs: 1_000, now: time.now, sleep: time.sleep, sample: async () => [process(1)] }
      )
    )
    expect(result.error).toBe('idle: afplay missing')
  })

  it('keeps the interval from the start of each sample, however long a sample takes', async () => {
    const time = virtualTime()
    const result = await time.drive(
      runPhases([{ name: 'idle', run: () => time.sleep(3_000) }], {
        intervalMs: 1_000,
        now: time.now,
        sleep: time.sleep,
        sample: async () => {
          await time.sleep(400)
          return [process(1)]
        }
      })
    )
    expect(result.samples.map((sample) => sample.atMs)).toEqual([0, 1_000, 2_000])
  })
})
