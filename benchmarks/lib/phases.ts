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
        const startedSampleAt = now()
        const processes = await options.sample()
        run.samples.push({ phase: phase.name, atMs: startedSampleAt - origin, processes })
        if (done) break
        // The interval runs from the start of a sample, so slow samples don't stretch it.
        const wait = Math.max(0, options.intervalMs - (now() - startedSampleAt))
        await Promise.race([sleep(wait), settled])
      } while (!done)
    })()

    let failure: unknown
    try {
      await Promise.all([work, sampling])
    } catch (error) {
      failure = error
      await Promise.allSettled([work, sampling])
    }
    run.phases.push({ name: phase.name, startedAtMs, endedAtMs: now() - origin })
    if (failure !== undefined) {
      run.failedPhase = phase.name
      run.error = `${phase.name}: ${failure instanceof Error ? failure.message : String(failure)}`
      return run
    }
  }
  return run
}
