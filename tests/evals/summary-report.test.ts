import { describe, expect, it } from 'vitest'
import {
  pickWinner,
  renderSummaryMarkdown,
  summarizeModel,
  type ModelResult,
  type SummaryAttempt,
  type SummaryReport
} from '../../evals/lib/summary-report'
import type { MeetingScore } from '../../evals/lib/summary-scoring'

const score = (overrides: Partial<MeetingScore> = {}): MeetingScore => ({
  meetingId: 'm1',
  failure: null,
  decisions: { expected: 2, generated: 2, matched: 2 },
  actionItems: { expected: 2, generated: 2, matched: 2 },
  openQuestions: { expected: 1, generated: 1, matched: 1 },
  owner: { correct: 2, total: 2 },
  dueDate: { correct: 2, total: 2 },
  evidence: { correct: 5, total: 5 },
  matches: [],
  ...overrides
})

const attempt = (overrides: Partial<SummaryAttempt> = {}): SummaryAttempt => ({
  model: 'a/model',
  run: 1,
  meetingId: 'm1',
  score: score(),
  call: { model: 'a/model', status: 200, latencyMs: 4_000, provider: 'DeepInfra' },
  usage: { prompt_tokens: 2_000, completion_tokens: 500 },
  cost: { usd: 0.001, charged: true },
  ...overrides
})

describe('summarizeModel', () => {
  it('pools the counts of every meeting and run before computing precision, recall and F1', () => {
    const result = summarizeModel('a/model', [
      attempt(),
      attempt({
        meetingId: 'm2',
        score: score({
          meetingId: 'm2',
          decisions: { expected: 2, generated: 4, matched: 1 },
          actionItems: { expected: 4, generated: 2, matched: 2 },
          openQuestions: { expected: 1, generated: 0, matched: 0 },
          owner: { correct: 1, total: 2 },
          dueDate: { correct: 0, total: 2 },
          evidence: { correct: 2, total: 3 }
        })
      })
    ])
    // Decisions: 3 matched of 6 generated and 4 expected.
    expect(result.decisions).toEqual({
      expected: 4,
      generated: 6,
      matched: 3,
      precision: 0.5,
      recall: 0.75,
      f1: 0.6
    })
    // Action Items: 4 matched of 4 generated and 6 expected.
    expect(result.actionItems.precision).toBe(1)
    expect(result.actionItems.recall).toBeCloseTo(4 / 6)
    expect(result.actionItems.f1).toBeCloseTo(0.8)
    expect(result.openQuestions.recall).toBe(0.5)
    expect(result.ownerAccuracy).toBe(0.75)
    expect(result.dueDateAccuracy).toBe(0.5)
    expect(result.evidenceValidity).toBe(0.875)
    expect(result.score).toBeCloseTo((0.6 + 0.8) / 2)
  })

  it('counts failed Summaries by kind and keeps their expected items as missed', () => {
    const failed = score({
      failure: { kind: 'schema', reason: 'The summary provider returned invalid JSON: x' },
      decisions: { expected: 2, generated: 0, matched: 0 },
      actionItems: { expected: 2, generated: 0, matched: 0 },
      openQuestions: { expected: 1, generated: 0, matched: 0 },
      owner: { correct: 0, total: 0 },
      dueDate: { correct: 0, total: 0 },
      evidence: { correct: 0, total: 0 }
    })
    const result = summarizeModel('a/model', [
      attempt(),
      attempt({ meetingId: 'm2', score: failed }),
      attempt({
        meetingId: 'm3',
        score: { ...failed, failure: { kind: 'provider', reason: 'HTTP 404' } },
        call: { model: 'a/model', status: 404, latencyMs: 300 },
        usage: undefined,
        cost: null
      }),
      attempt({ meetingId: 'm4' })
    ])
    expect(result.summaries).toBe(4)
    expect(result.failures).toEqual({ schema: 1, provider: 1 })
    expect(result.schemaFailureRate).toBe(0.25)
    expect(result.failureRate).toBe(0.5)
    expect(result.decisions.recall).toBe(0.5)
    expect(result.decisions.precision).toBe(1)
  })

  it('reports latency, tokens, cost and providers of the answered requests', () => {
    const result = summarizeModel('a/model', [
      attempt({ call: { model: 'a/model', status: 200, latencyMs: 3_000, provider: 'Fireworks' } }),
      attempt({
        call: { model: 'a/model', status: 200, latencyMs: 9_000, provider: 'DeepInfra' },
        usage: {
          prompt_tokens: 3_000,
          completion_tokens: 1_500,
          completion_tokens_details: { reasoning_tokens: 1_000 }
        },
        cost: { usd: 0.003, charged: false }
      }),
      attempt({ call: { model: 'a/model', status: 200, latencyMs: 5_000, provider: 'DeepInfra' } }),
      // The engine gave up before asking (no request reached the relay).
      attempt({ call: null, usage: undefined, cost: null })
    ])
    expect(result.latencyMs).toEqual({ median: 5_000, max: 9_000 })
    expect(result.tokens).toEqual({
      prompt: (2_000 + 3_000 + 2_000) / 3,
      completion: (500 + 1_500 + 500) / 3,
      reasoning: 1_000 / 3
    })
    expect(result.costUsd).toEqual({
      total: expect.closeTo(0.005, 10),
      perSummary: expect.closeTo(0.005 / 4, 10),
      allCharged: false
    })
    expect(result.providers).toEqual({ DeepInfra: 2, Fireworks: 1 })
  })

  it('leaves out of latency and cost the requests that never got an answer', () => {
    const result = summarizeModel('a/model', [
      attempt(),
      attempt({
        meetingId: 'm2',
        call: { model: 'a/model', status: 502, latencyMs: 3, error: 'ECONNRESET' },
        usage: undefined,
        cost: null
      })
    ])
    expect(result.latencyMs).toEqual({ median: 4_000, max: 4_000 })
    // Nothing was priced from tokens, so no footnote.
    expect(result.costUsd.allCharged).toBe(true)
  })

  it('scores each run apart, to show how much the same model varies', () => {
    const missedHalf = score({ decisions: { expected: 2, generated: 1, matched: 1 } })
    const result = summarizeModel('a/model', [
      attempt({ run: 1 }),
      attempt({ run: 2, score: missedHalf })
    ])
    expect(result.scoreByRun).toEqual([1, expect.closeTo((2 / 3 + 1) / 2, 10)])
  })

  it('reports zero, not NaN, when there was nothing to count', () => {
    const result = summarizeModel('a/model', [
      attempt({
        score: score({
          decisions: { expected: 0, generated: 0, matched: 0 },
          owner: { correct: 0, total: 0 },
          dueDate: { correct: 0, total: 0 },
          evidence: { correct: 0, total: 0 }
        }),
        call: null,
        usage: undefined,
        cost: null
      })
    ])
    expect(result.decisions).toMatchObject({ precision: 0, recall: 0, f1: 0 })
    expect(result.ownerAccuracy).toBeNull()
    expect(result.evidenceValidity).toBeNull()
    expect(result.latencyMs).toBeNull()
    expect(result.tokens).toBeNull()
  })
})

const result = (overrides: Partial<ModelResult>): ModelResult => ({
  ...summarizeModel('a/model', [attempt()]),
  ...overrides
})

describe('pickWinner', () => {
  it('picks the eligible model with the best score', () => {
    expect(
      pickWinner([
        result({ model: 'a', score: 0.7 }),
        result({ model: 'b', score: 0.8 }),
        result({ model: 'c', score: 0.95, failureRate: 0.2 })
      ])
    ).toEqual({ model: 'b', reason: expect.stringContaining('best score') })
  })

  it('breaks a near tie (scores within 0.05) by the faster model', () => {
    expect(
      pickWinner([
        result({ model: 'a', score: 0.8, latencyMs: { median: 12_000, max: 20_000 } }),
        result({ model: 'b', score: 0.77, latencyMs: { median: 6_000, max: 9_000 } }),
        result({ model: 'c', score: 0.7, latencyMs: { median: 2_000, max: 3_000 } })
      ])
    ).toEqual({ model: 'b', reason: expect.stringContaining('faster') })
  })

  it('names no winner when no model is eligible, saying what each one missed', () => {
    const winner = pickWinner([
      result({ model: 'a', failureRate: 0.25 }),
      result({ model: 'b', evidenceValidity: 0.5 }),
      result({ model: 'c', latencyMs: { median: 45_000, max: 60_000 } }),
      result({ model: 'd', costUsd: { total: 1, perSummary: 0.05, allCharged: true } })
    ])
    expect(winner.model).toBeNull()
    expect(winner.reason).toContain('a: 25% of Summaries failed')
    expect(winner.reason).toContain('b: 50% of evidence links valid')
    expect(winner.reason).toContain('c: median latency 45.0 s')
    expect(winner.reason).toContain('d: $0.0500 per Summary')
  })
})

describe('renderSummaryMarkdown', () => {
  it('shows a row per model, the winner and the rule that picked it', () => {
    const models = [summarizeModel('a/model', [attempt()])]
    const report: SummaryReport = {
      generatedAt: '2026-12-22T12:00:00.000Z',
      commit: 'abc1234',
      machine: 'Apple M5, 16 GB',
      os: 'macOS 26.6.2 (25G83)',
      whisperModel: 'large-v3-turbo-q5_0',
      speakerSeparation: true,
      runs: 1,
      matchThreshold: 0.4,
      estimate: [],
      models,
      winner: pickWinner(models),
      attempts: [attempt()]
    }
    const markdown = renderSummaryMarkdown(report)
    expect(markdown).toContain('| a/model | 100% / 100% / 1.00 | 100% / 100% / 1.00 | 100% |')
    expect(markdown).toContain('**Winner: a/model**')
    expect(markdown).toContain('Eligible: at most 10% of Summaries failed')
  })
})
