// Drives the Meeting engine through the summary eval: imports each synthetic meeting once (its
// Final Transcript is then shared by every model), then, per model and run, switches Settings
// to the model and regenerates each meeting's Summary through the relay, one at a time.
import type { MeetingEngine, Segment } from '../../src/engine'
import type { MeetingGroundTruth } from './ground-truth'
import { summaryCost, type ModelPricing } from './summary-cost'
import type { SummaryRelay } from './summary-relay'
import type { SummaryAttempt } from './summary-report'
import { CATEGORIES, scoreSummary, type SummaryOutcome } from './summary-scoring'

export interface EvalMeeting {
  truth: MeetingGroundTruth
  audioPath: string
}

export interface TranscribedMeeting {
  truth: MeetingGroundTruth
  /** The engine's Meeting id. */
  meetingId: string
  segments: Segment[]
}

/**
 * Runs `start`, which resolves with a Meeting id, and resolves once that Meeting is ready
 * (rejects if it failed). Events that arrive before the id is known are kept, not lost.
 */
export function untilReady(engine: MeetingEngine, start: () => Promise<string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const finished = new Map<string, string | null>()
    let meetingId: string | undefined
    let unsubscribe = (): void => {}
    const settle = (): void => {
      if (meetingId === undefined || !finished.has(meetingId)) return
      unsubscribe()
      const failure = finished.get(meetingId)
      if (failure === null) resolve(meetingId)
      else reject(new Error(`Meeting ${meetingId} failed: ${failure}`))
    }
    unsubscribe = engine.subscribe((event) => {
      if (event.type !== 'meeting-stage-changed') return
      if (event.stage === 'ready') finished.set(event.meetingId, null)
      else if (event.stage === 'failed') finished.set(event.meetingId, event.reason ?? 'unknown')
      else return
      settle()
    })
    start().then(
      (id) => {
        meetingId = id
        settle()
      },
      (error: unknown) => {
        unsubscribe()
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    )
  })
}

/**
 * Imports every meeting, one at a time, and returns its Final Transcript. The relay refuses
 * the Summary each import asks for, so no model is called (and paid) yet.
 */
export async function transcribeMeetings(
  engine: MeetingEngine,
  relay: SummaryRelay,
  meetings: EvalMeeting[],
  log: (line: string) => void = () => {}
): Promise<TranscribedMeeting[]> {
  relay.setUpstream(null)
  const transcribed: TranscribedMeeting[] = []
  for (const { truth, audioPath } of meetings) {
    const meetingId = await untilReady(engine, async () => (await engine.importFile(audioPath)).id)
    const segments = engine.getMeeting(meetingId)!.finalTranscript
    log(`  ${truth.id}: ${segments.length} Segments`)
    transcribed.push({ truth, meetingId, segments })
  }
  relay.takeCalls()
  return transcribed
}

/**
 * Summarizes every meeting `runs` times with each model, as the app would after the User picked
 * that model in Settings, and scores each Summary. One request at a time, so latencies are not
 * skewed by each other.
 */
export async function summarizeMeetings(
  engine: MeetingEngine,
  relay: SummaryRelay,
  upstream: string,
  meetings: TranscribedMeeting[],
  options: {
    models: ModelPricing[]
    runs: number
    log?: (line: string) => void
    /**
     * Where the engine summarizes (default OpenRouter). For Groq, the eval ticks the Zero Data
     * Retention confirmation for the User, who runs it only after turning ZDR on in the console.
     */
    provider?: 'openrouter' | 'groq'
  }
): Promise<SummaryAttempt[]> {
  const log = options.log ?? (() => {})
  relay.setUpstream(upstream)
  const attempts: SummaryAttempt[] = []
  for (const pricing of options.models) {
    engine.updateSettings(
      options.provider === 'groq'
        ? { summaryProvider: 'groq', groqModel: pricing.model, groqZdrConfirmed: true }
        : { summaryProvider: 'openrouter', openRouterModel: pricing.model }
    )
    for (let run = 1; run <= options.runs; run++) {
      for (const meeting of meetings) {
        await untilReady(engine, async () => {
          await engine.regenerateSummary(meeting.meetingId)
          return meeting.meetingId
        })
        const detail = engine.getMeeting(meeting.meetingId)!
        // A failed retry keeps the previous Summary, so the failure reason decides.
        const outcome: SummaryOutcome =
          detail.summaryFailureReason !== null
            ? { ok: false, reason: detail.summaryFailureReason }
            : { ok: true, summary: detail.summary! }
        const call = relay.takeCalls().at(-1) ?? null
        const score = scoreSummary(meeting.truth, meeting.segments, outcome)
        attempts.push({
          model: pricing.model,
          run,
          meetingId: meeting.truth.id,
          score,
          call,
          ...(call?.usage ? { usage: call.usage } : {}),
          cost: summaryCost(call?.usage, pricing)
        })
        const found = CATEGORIES.map((c) => `${score[c].matched}/${score[c].expected}`).join(' ')
        log(
          `  ${pricing.model} run ${run} ${meeting.truth.id}: ` +
            (score.failure ? `failed (${score.failure.reason.slice(0, 120)})` : `found ${found}`) +
            (call ? `, ${(call.latencyMs / 1000).toFixed(1)} s` : '')
        )
      }
    }
  }
  relay.setUpstream(null)
  return attempts
}
