import { describe, expect, it } from 'vitest'
import {
  answerIsCorrect,
  parseAskDataset,
  renderAskMarkdown,
  scoreAnswer,
  scoreRetrieval,
  sentSegmentIds,
  summarizeAnswers,
  summarizeRetrieval,
  type AskReport,
  type AnswerAttempt,
  type RetrievalOutcome
} from '../../evals/lib/ask'
import { answerRequestBody } from '../../src/engine/questions'
import type { Answer, Citation } from '../../src/engine/types'

describe('parseAskDataset', () => {
  const turns = new Map([['01-planning', 10]])
  const valid = {
    schemaVersion: 1,
    questions: [
      {
        id: 'a1',
        meeting: '01-planning',
        question: 'Quem corrige o login?',
        turns: [3, 4],
        expected: 'Bruno'
      }
    ],
    offTopic: ['Qual a senha do Wi-Fi?']
  }

  it('reads Questions with the turns that answer them and their expected answer', () => {
    expect(parseAskDataset(valid, turns)).toEqual({
      questions: [
        {
          id: 'a1',
          meeting: '01-planning',
          question: 'Quem corrige o login?',
          turns: [3, 4],
          expected: 'Bruno'
        }
      ],
      offTopic: ['Qual a senha do Wi-Fi?']
    })
  })

  it.each([
    [{ ...valid, questions: [{ ...valid.questions[0], expected: ' ' }] }, 'a1: blank expected'],
    [{ ...valid, questions: [{ ...valid.questions[0], expected: 'de a' }] }, 'a1: blank expected'],
    [{ ...valid, questions: [{ ...valid.questions[0], turns: [10] }] }, 'a1: turn 10'],
    [{ ...valid, questions: [{ ...valid.questions[0], question: '' }] }, 'a1: blank query'],
    [{ ...valid, questions: 'none' }, 'needs queries'],
    [{ ...valid, offTopic: [''] }, 'offTopic']
  ])('refuses a mistake (%#)', (json, message) => {
    expect(() => parseAskDataset(json, turns)).toThrow(message)
  })

  it('reads the dataset that ships with the eval', async () => {
    const { readFile } = await import('node:fs/promises')
    const { join } = await import('node:path')
    const json = JSON.parse(
      await readFile(join(__dirname, '../../evals/datasets/ask/questions.json'), 'utf8')
    )
    const dataset = parseAskDataset(
      json,
      new Map(
        Array.from({ length: 8 }, (_, i) => [
          [
            '01-sprint-planning',
            '02-incident-postmortem',
            '03-one-on-one',
            '04-product-roadmap',
            '05-client-kickoff',
            '06-design-review',
            '07-hiring-sync',
            '08-architecture-discussion'
          ][i],
          30
        ])
      )
    )
    expect(dataset.questions.length).toBeGreaterThanOrEqual(20)
    expect(dataset.offTopic.length).toBeGreaterThanOrEqual(5)
  })
})

describe('sentSegmentIds', () => {
  it('reads the Segment IDs a Question sent from the request the engine builds', () => {
    const segment = (id: number, startMs: number, text: string) => ({
      id,
      channel: null,
      speaker: 'Speaker 1',
      startMs,
      endMs: startMs + 1_000,
      text
    })
    const body = answerRequestBody(
      'Quem corrige o login? #99 [00:00:00]',
      [
        {
          meeting: { id: 'm1', title: 'Planning', createdAt: '2026-12-20T15:00:00.000Z' },
          passages: [
            [segment(3, 0, 'Bom dia.'), segment(4, 1_000, 'O #7 quebrou.')],
            [segment(9, 9_000, 'Ok.')]
          ]
        },
        {
          meeting: { id: 'm2', title: null, createdAt: '2026-12-21T15:00:00.000Z' },
          passages: [[segment(12, 0, 'Tchau.')]]
        }
      ],
      { model: 'x', openRouter: true }
    )
    expect(sentSegmentIds(body)).toEqual([3, 4, 9, 12])
  })

  it('finds none in a request that is not a Question', () => {
    expect(
      sentSegmentIds({ messages: [{ role: 'user', content: 'Transcript:\n#1 [00:00:00] A: oi' }] })
    ).toEqual([])
    expect(sentSegmentIds({})).toEqual([])
  })
})

describe('answerIsCorrect', () => {
  it.each([
    ['O Bruno corrige o login até quarta-feira.', 'Bruno', true],
    ['Deploy só de segunda a quinta-feira.', 'segunda a quinta', true],
    ['O impacto durou cinquenta minutos.', '50 minutos', true],
    ['Durou 50 minutos.', '50 minutos', true],
    ['A proposta estava uns 20% abaixo do mercado.', '20%', true],
    ['O aplicativo será feito em React Native.', 'React Native', true],
    ['A Carla revisa o pull request.', 'Bruno', false],
    ['Deploy só na segunda.', 'segunda a quinta', false]
  ])('%s → %s: %s', (answer, expected, correct) => {
    expect(answerIsCorrect(answer, expected)).toBe(correct)
  })
})

const span = { meetingId: 'm1', spans: [{ startMs: 10_000, endMs: 20_000 }] }
const segments = new Map([
  [1, { meetingId: 'm1', startMs: 0, endMs: 9_000 }],
  [2, { meetingId: 'm1', startMs: 9_000, endMs: 12_000 }],
  [3, { meetingId: 'm2', startMs: 10_000, endMs: 20_000 }]
])

describe('scoreRetrieval', () => {
  it('finds a Question when a Segment it sent overlaps a turn that answers it', () => {
    expect(scoreRetrieval('a1', [1, 2], span, segments, 900)).toEqual({
      id: 'a1',
      offTopic: false,
      found: true,
      segmentsSent: 2,
      promptTokens: 900
    })
    expect(scoreRetrieval('a2', [1, 3], span, segments, 800).found).toBe(false)
    expect(scoreRetrieval('off1', [], null, segments, 0)).toEqual({
      id: 'off1',
      offTopic: true,
      found: false,
      segmentsSent: 0,
      promptTokens: 0
    })
  })

  it('counts an off-topic Question as kept on the Mac when it sent nothing', () => {
    const onTopic: RetrievalOutcome[] = [
      { id: 'a1', offTopic: false, found: true, segmentsSent: 6, promptTokens: 1_000 },
      { id: 'a2', offTopic: false, found: false, segmentsSent: 4, promptTokens: 600 }
    ]
    const offTopic: RetrievalOutcome[] = [
      { id: 'off1', offTopic: true, found: false, segmentsSent: 0, promptTokens: 0 },
      { id: 'off2', offTopic: true, found: false, segmentsSent: 3, promptTokens: 500 }
    ]
    expect(summarizeRetrieval([...onTopic, ...offTopic])).toEqual({
      recall: 0.5,
      meanSegmentsSent: 5,
      meanPromptTokens: 800,
      offTopicSentNothing: 1,
      offTopicQuestions: 2
    })
  })
})

const citation = (segmentId: number): Citation => ({
  meetingId: segments.get(segmentId)!.meetingId,
  meetingTitle: 'Planning',
  meetingCreatedAt: '2026-12-20T15:00:00.000Z',
  segmentId,
  startMs: segments.get(segmentId)!.startMs,
  speaker: null,
  text: '…'
})

const answered = (...claims: { text: string; cited: number[] }[]): Answer => ({
  kind: 'answered',
  claims: claims.map((c) => ({ text: c.text, citations: c.cited.map(citation) })),
  windowDays: 30,
  provider: 'openrouter',
  model: 'm'
})

describe('scoreAnswer', () => {
  const question = { id: 'a1', expected: 'Bruno', target: span }

  it('scores an on-topic Answer: correct by its expected words, Citations valid when they overlap an answering turn', () => {
    expect(
      scoreAnswer(question, answered({ text: 'O Bruno corrige.', cited: [2, 3] }), segments, {
        latencyMs: 1_200,
        costUsd: 0.0003
      })
    ).toEqual({
      id: 'a1',
      offTopic: false,
      outcome: 'answered',
      correct: true,
      citations: 2,
      validCitations: 1,
      latencyMs: 1_200,
      costUsd: 0.0003
    })
  })

  it('scores "not found" as wrong on topic and right off topic, and a failure as a failure', () => {
    const notFound: Answer = { kind: 'not-found', reason: 'unsupported', windowDays: 30 }
    const call = { latencyMs: 0, costUsd: null }
    expect(scoreAnswer(question, notFound, segments, call)).toMatchObject({
      outcome: 'not-found',
      correct: false
    })
    expect(
      scoreAnswer({ id: 'off1', expected: null, target: null }, notFound, segments, call)
    ).toMatchObject({
      offTopic: true,
      outcome: 'not-found',
      correct: true
    })
    expect(
      scoreAnswer(
        { id: 'off1', expected: null, target: null },
        answered({ text: 'x', cited: [1] }),
        segments,
        call
      )
    ).toMatchObject({ outcome: 'answered', correct: false, citations: 1, validCitations: 0 })
    expect(scoreAnswer(question, new Error('HTTP 500'), segments, call)).toMatchObject({
      outcome: 'failed',
      correct: false,
      failure: 'HTTP 500'
    })
  })

  it('scores a Question that search by meaning could not judge as a failure, saying why', () => {
    const call = { latencyMs: 5_000, costUsd: null }
    const unavailable: Answer = { kind: 'unavailable', reason: 'timed-out' }
    expect(scoreAnswer(question, unavailable, segments, call)).toMatchObject({
      outcome: 'failed',
      correct: false,
      citations: 0,
      failure: 'search by meaning could not run (timed-out)'
    })
  })
})

describe('summarizeAnswers', () => {
  it('pools correctness, Citation validity, not-found rates, latency and cost', () => {
    const attempt = (overrides: Partial<AnswerAttempt>): AnswerAttempt => ({
      id: 'a',
      offTopic: false,
      outcome: 'answered',
      correct: true,
      citations: 2,
      validCitations: 2,
      latencyMs: 1_000,
      costUsd: 0.001,
      ...overrides
    })
    expect(
      summarizeAnswers([
        attempt({}),
        attempt({ correct: false, validCitations: 1, latencyMs: 3_000 }),
        attempt({ outcome: 'not-found', correct: false, citations: 0, validCitations: 0 }),
        attempt({
          outcome: 'failed',
          correct: false,
          citations: 0,
          validCitations: 0,
          costUsd: null
        }),
        attempt({
          offTopic: true,
          outcome: 'not-found',
          correct: true,
          citations: 0,
          validCitations: 0
        }),
        attempt({
          offTopic: true,
          outcome: 'answered',
          correct: false,
          citations: 1,
          validCitations: 0
        })
      ])
    ).toEqual({
      onTopicAnswers: 4,
      correct: 0.25,
      notFoundOnTopic: 0.25,
      citationValidity: 3 / 5,
      offTopicAnswers: 2,
      notFoundOffTopic: 0.5,
      failures: 1,
      medianLatencyMs: 1_000,
      costUsd: 0.005
    })
  })
})

describe('renderAskMarkdown', () => {
  const report: AskReport = {
    generatedAt: '2026-12-25T12:00:00.000Z',
    commit: 'abc1234',
    machine: 'Apple M5, 16 GB',
    os: 'macOS 26.6.2 (25G83)',
    whisperModel: 'ggml-large-v3-turbo-q5_0.bin',
    embeddingModel: 'multilingual-e5-small',
    speakerSeparation: true,
    meetings: 8,
    segments: 312,
    questions: 21,
    offTopicQuestions: 6,
    retrieval: {
      recall: 0.952,
      meanSegmentsSent: 18.4,
      meanPromptTokens: 1_234,
      offTopicSentNothing: 2,
      offTopicQuestions: 6
    },
    retrievalPerQuestion: [
      { id: 'a01', offTopic: false, found: false, segmentsSent: 12, promptTokens: 900 },
      { id: 'off1', offTopic: true, found: false, segmentsSent: 0, promptTokens: 0 },
      { id: 'off2', offTopic: true, found: false, segmentsSent: 3, promptTokens: 420 },
      { id: 'off3', offTopic: true, found: false, segmentsSent: 1, promptTokens: 300 }
    ],
    answers: null
  }

  it('reports the free retrieval part and how to run the paid answer part', () => {
    const markdown = renderAskMarkdown(report)
    expect(markdown).toContain('# Ask eval')
    expect(markdown).toContain('| 95% | 18.4 | ~1,234 | 2 of 6 |')
    expect(markdown).toContain('Missed: a01.')
    expect(markdown).toContain('Off-topic Questions that still sent Segments: off2 (3), off3 (1).')
    expect(markdown).toContain('npm run eval:ask -- --yes')
  })

  it('reports the answer part once it ran', () => {
    const markdown = renderAskMarkdown({
      ...report,
      retrievalPerQuestion: [],
      answers: {
        model: 'deepseek/deepseek-v4.1-flash',
        runs: 1,
        summary: {
          onTopicAnswers: 21,
          correct: 0.81,
          notFoundOnTopic: 0.05,
          citationValidity: 0.9,
          offTopicAnswers: 6,
          notFoundOffTopic: 1,
          failures: 0,
          medianLatencyMs: 2_345,
          costUsd: 0.0123
        },
        attempts: []
      }
    })
    expect(markdown).toContain(
      '| deepseek/deepseek-v4.1-flash | 81% | 90% | 5% | 100% | 0 | 2.3 s | $0.0123 |'
    )
    expect(markdown).toContain('Every Question was found.')
    expect(markdown).toContain('No off-topic Question sent a Segment.')
  })
})
