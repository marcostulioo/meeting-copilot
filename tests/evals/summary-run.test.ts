import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseGroundTruth, type MeetingGroundTruth } from '../../evals/lib/ground-truth'
import type { ModelPricing } from '../../evals/lib/summary-cost'
import { SummaryRelay } from '../../evals/lib/summary-relay'
import { summarizeMeetings, transcribeMeetings } from '../../evals/lib/summary-run'
import type { TestEngine } from '../support/engine'
import { chatCompletion, FakeLlmServer } from '../support/fake-llm-server'
import { startWithFakeWhisperServer, transcriptAnswer } from '../support/fake-whisper'

const DATASET = join(__dirname, '..', '..', 'evals', 'datasets', 'synthetic-meetings')
const load = (id: string): MeetingGroundTruth =>
  parseGroundTruth(JSON.parse(readFileSync(join(DATASET, `${id}.ground-truth.json`), 'utf8')))
const meetings = [load('03-one-on-one'), load('06-design-review')]

const pricing = (model: string): ModelPricing => ({
  model,
  endpoints: 1,
  promptUsdPerToken: { min: 0.0000001, max: 0.0000002 },
  completionUsdPerToken: { min: 0.000001, max: 0.000002 }
})

/** What a model that gets everything right answers: the ground truth, citing the right Segments. */
function perfectSummary(truth: MeetingGroundTruth, segmentIds: number[]): Record<string, unknown> {
  const evidence = (turns: number[]): number[] => turns.map((turn) => segmentIds[turn - 1])
  return {
    title: truth.title,
    mainLanguage: 'portuguese',
    decisions: truth.decisions.map((d) => ({
      text: d.text,
      evidenceSegmentIds: evidence(d.evidenceTurns)
    })),
    actionItems: truth.actionItems.map((a) => ({
      text: a.text,
      owner: a.owner && truth.speakers.find((s) => s.id === a.owner)!.name,
      dueDate: a.dueDate,
      evidenceSegmentIds: evidence(a.evidenceTurns)
    })),
    openQuestions: truth.openQuestions.map((q) => ({
      text: q.text,
      evidenceSegmentIds: evidence(q.evidenceTurns)
    }))
  }
}

let engine: TestEngine | undefined
let relay: SummaryRelay | undefined
let openRouter: FakeLlmServer | undefined
afterEach(async () => {
  await engine?.dispose()
  await relay?.close()
  await openRouter?.close()
  engine = relay = openRouter = undefined
})

describe('the summary eval run', () => {
  it('summarizes each transcribed meeting with each model through the engine and scores it', async () => {
    relay = await SummaryRelay.start()
    // The fake whisper-server transcribes each meeting into one Segment per scripted turn.
    engine = await startWithFakeWhisperServer(
      {
        inference: meetings.map((truth) =>
          transcriptAnswer(
            truth.turns.map((t) => ({ start: t.startMs / 1000, end: t.endMs / 1000, text: t.text }))
          )
        )
      },
      { summary: { openRouterBaseUrl: relay.baseUrl, environmentApiKey: 'sk-or-test' } }
    )
    openRouter = await FakeLlmServer.start()
    openRouter.answerWith((request) => {
      const transcript = request.body.messages[1].content
      const truth = meetings.find((m) => transcript.includes(m.turns[0].text))!
      const segmentIds = [...transcript.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1]))
      const content =
        request.body.model === 'good/model' ? perfectSummary(truth, segmentIds) : 'not JSON'
      return {
        delayMs: 20,
        body: {
          ...chatCompletion(content as never, { model: request.body.model, provider: 'Fake' }),
          usage: { prompt_tokens: 2_000, completion_tokens: 400, cost: 0.0005 }
        }
      }
    })
    const lines: string[] = []

    const transcribed = await transcribeMeetings(
      engine.engine,
      relay,
      meetings.map((truth) => ({ truth, audioPath: join(DATASET, truth.audio) })),
      (line) => lines.push(line)
    )
    // Importing asked for a Summary, but the relay refused it before any model was called.
    expect(openRouter.requests).toHaveLength(0)
    expect(transcribed.map((t) => [t.truth.id, t.segments.length])).toEqual([
      ['03-one-on-one', 13],
      ['06-design-review', 14]
    ])

    const attempts = await summarizeMeetings(
      engine.engine,
      relay,
      openRouter.baseUrl,
      transcribed,
      {
        models: [pricing('good/model'), pricing('broken/model')],
        runs: 2,
        log: (line) => lines.push(line)
      }
    )

    expect(openRouter.requests.map((r) => r.body.model)).toEqual([
      ...Array(4).fill('good/model'),
      ...Array(4).fill('broken/model')
    ])
    for (const request of openRouter.requests) {
      expect(request.body.provider).toEqual({
        data_collection: 'deny',
        zdr: true,
        require_parameters: true
      })
      expect(request.headers.authorization).toBe('Bearer sk-or-test')
    }
    expect(attempts).toHaveLength(8)
    const good = attempts.filter((a) => a.model === 'good/model')
    expect(good.map((a) => [a.run, a.meetingId])).toEqual([
      [1, '03-one-on-one'],
      [1, '06-design-review'],
      [2, '03-one-on-one'],
      [2, '06-design-review']
    ])
    for (const attempt of good) {
      const truth = meetings.find((m) => m.id === attempt.meetingId)!
      expect(attempt.score).toMatchObject({
        failure: null,
        decisions: { matched: truth.decisions.length },
        actionItems: { matched: truth.actionItems.length },
        openQuestions: { matched: truth.openQuestions.length },
        owner: { correct: truth.actionItems.length },
        dueDate: { correct: truth.actionItems.length },
        evidence: { correct: attempt.score.evidence.total }
      })
      expect(attempt.call).toMatchObject({ model: 'good/model', status: 200, provider: 'Fake' })
      expect(attempt.call!.latencyMs).toBeGreaterThanOrEqual(20)
      expect(attempt.cost).toEqual({ usd: 0.0005, charged: true })
    }
    // A failed Summary leaves the previous model's one in place; the eval must not score it.
    for (const attempt of attempts.filter((a) => a.model === 'broken/model')) {
      expect(attempt.score.failure).toMatchObject({ kind: 'schema' })
      expect(attempt.score.decisions.matched).toBe(0)
    }
    expect(lines).toContain('  03-one-on-one: 13 Segments')
    expect(
      lines.some((l) => l.startsWith('  good/model run 1 03-one-on-one: found 1/1 2/2 1/1'))
    ).toBe(true)
    expect(lines.some((l) => l.startsWith('  broken/model run 2 06-design-review: failed'))).toBe(
      true
    )
  })

  it('summarizes through Groq, Zero Data Retention confirmed, when the eval targets Groq', async () => {
    relay = await SummaryRelay.start({ provider: 'groq' })
    const [truth] = meetings
    engine = await startWithFakeWhisperServer(
      {
        inference: transcriptAnswer(
          truth.turns.map((t) => ({ start: t.startMs / 1000, end: t.endMs / 1000, text: t.text }))
        )
      },
      { summary: { groqBaseUrl: relay.baseUrl, environmentGroqApiKey: 'gsk_test' } }
    )
    openRouter = await FakeLlmServer.start()
    openRouter.answerWith((request) => ({
      body: {
        ...chatCompletion(
          perfectSummary(
            truth,
            [...request.body.messages[1].content.matchAll(/^#(\d+) /gm)].map((m) => Number(m[1]))
          ) as never,
          { model: request.body.model }
        ),
        usage: { prompt_tokens: 2_000, completion_tokens: 400 }
      }
    }))
    // As the eval command does: the import's own Summary then reaches the relay, which refuses it.
    engine.engine.updateSettings({ summaryProvider: 'groq', groqZdrConfirmed: true })
    const transcribed = await transcribeMeetings(engine.engine, relay, [
      { truth, audioPath: join(DATASET, truth.audio) }
    ])
    expect(openRouter.requests).toHaveLength(0)

    const attempts = await summarizeMeetings(
      engine.engine,
      relay,
      openRouter.baseUrl,
      transcribed,
      {
        models: [pricing('openai/gpt-oss-120b')],
        runs: 1,
        provider: 'groq'
      }
    )

    expect(engine.engine.getSettings()).toMatchObject({
      summaryProvider: 'groq',
      groqModel: 'openai/gpt-oss-120b',
      groqZdrConfirmed: true
    })
    expect(engine.llm.requests).toHaveLength(0)
    expect(openRouter.requests).toHaveLength(1)
    expect(openRouter.requests[0].headers.authorization).toBe('Bearer gsk_test')
    expect(openRouter.requests[0].body.provider).toBeUndefined()
    expect(attempts).toHaveLength(1)
    expect(attempts[0].score.failure).toBeNull()
    expect(attempts[0].cost).toEqual({ usd: 2_000 * 0.0000002 + 400 * 0.000002, charged: false })
  })

  it('stops when a meeting cannot be transcribed or imported', async () => {
    relay = await SummaryRelay.start()
    engine = await startWithFakeWhisperServer(
      { inference: { status: 500, body: { error: 'model crashed' } } },
      { summary: { openRouterBaseUrl: relay.baseUrl, environmentApiKey: 'sk-or-test' } }
    )
    const [truth] = meetings

    await expect(
      transcribeMeetings(engine.engine, relay, [{ truth, audioPath: join(DATASET, truth.audio) }])
    ).rejects.toThrow(/^Meeting .+ failed: /)
    await expect(
      transcribeMeetings(engine.engine, relay, [{ truth, audioPath: join(DATASET, 'missing.m4a') }])
    ).rejects.toThrow()
  })
})
