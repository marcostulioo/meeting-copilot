// Runs the benchmark's phases one after the other while sampling the app's memory, so every
// sample says which phase it belongs to.
import type { ProcessSample, Sample } from './memory-report'

/** One step of the benchmark: `run` drives the app and resolves when the phase is over. */
export interface Phase {
  name: string
  run(): Promise<void>
}

export interface PhaseTiming {
  name: string
  /** Milliseconds since the first phase started. */
  startedAtMs: number
  endedAtMs: number
}

export interface PhaseRunOptions {
  /** Reads every app process's memory. */
  sample(): Promise<ProcessSample[]>
  /** Time between the start of one sample and the next. */
  intervalMs: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export interface PhaseRun {
  samples: Sample[]
  phases: PhaseTiming[]
  /** Set when a phase (or the sampler) failed: the phases after it never ran. */
  error?: string
  /** The phase that failed. */
  failedPhase?: string
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Runs the phases in order. Each phase is sampled at its start and then every `intervalMs`
 * until its work resolves. A failure stops the run but keeps the samples taken so far.
 */
export async function runPhases(phases: Phase[], options: PhaseRunOptions): Promise<PhaseRun> {
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? realSleep
  const origin = now()
  const run: PhaseRun = { samples: [], phases: [] }

  for (const phase of phases) {
    const startedAtMs = now() - origin
    let done = false
    const work = phase.run().finally(() => {
      done = true
    })
    const settled = work.then(
      () => undefined,
      () => undefined
    )
    const sampling = (async () => {
      do {
        const atMs = now() - origin
        const processes = await options.sample()
        run.samples.push({ phase: phase.name, atMs, processes })
        if (done) break
        await Promise.race([sleep(options.intervalMs), settled])
      } while (!done)
    })()

    try {
      await Promise.all([work, sampling])
    } catch (error) {
      await Promise.allSettled([work, sampling])
      run.phases.push({ name: phase.name, startedAtMs, endedAtMs: now() - origin })
      run.failedPhase = phase.name
      run.error = `${phase.name}: ${error instanceof Error ? error.message : String(error)}`
      return run
    }
    run.phases.push({ name: phase.name, startedAtMs, endedAtMs: now() - origin })
  }
  return run
}
