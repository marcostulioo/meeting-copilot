import { describe, expect, it } from 'vitest'
import {
  chooseMinSimilarity,
  firstRelevantRank,
  parseRetrievalDataset,
  pickRetrievalWinner,
  recallAt,
  renderRetrievalMarkdown,
  type RetrievalResult
} from '../../evals/lib/retrieval'

describe('parseRetrievalDataset', () => {
  const turns = new Map([
    ['01-planning', 10],
    ['02-incident', 4]
  ])
  const valid = {
    schemaVersion: 1,
    queries: [{ id: 'q1', meeting: '01-planning', query: 'quem conserta o login', turns: [3, 4] }],
    offTopic: ['receita de bolo']
  }

  it('reads queries with the turns that answer them, and the off-topic queries', () => {
    expect(parseRetrievalDataset(valid, turns)).toEqual({
      queries: [
        { id: 'q1', meeting: '01-planning', query: 'quem conserta o login', turns: [3, 4] }
      ],
      offTopic: ['receita de bolo']
    })
  })

  it.each([
    [{ ...valid, schemaVersion: 2 }, 'schemaVersion'],
    [
      { ...valid, queries: [{ ...valid.queries[0], meeting: '09-none' }] },
      'unknown meeting 09-none'
    ],
    [{ ...valid, queries: [{ ...valid.queries[0], turns: [10] }] }, 'q1: turn 10'],
    [{ ...valid, queries: [{ ...valid.queries[0], turns: [] }] }, 'q1: no turns'],
    [{ ...valid, queries: [{ ...valid.queries[0], query: ' ' }] }, 'q1: blank query'],
    [{ ...valid, queries: [valid.queries[0], valid.queries[0]] }, 'q1 twice'],
    [{ ...valid, offTopic: [3] }, 'offTopic'],
    [null, 'not an object']
  ])('refuses a dataset with a mistake (%#)', (json, message) => {
    expect(() => parseRetrievalDataset(json, turns)).toThrow(message)
  })
})

describe('firstRelevantRank', () => {
  const target = {
    meetingId: 'm1',
    spans: [
      { startMs: 10_000, endMs: 15_000 },
      { startMs: 30_000, endMs: 32_000 }
    ]
  }

  it('is the 1-based rank of the first Segment of the meeting that overlaps an answering turn', () => {
    expect(
      firstRelevantRank(
        [
          null, // a title hit still takes a place in the list
          { meetingId: 'm2', startMs: 10_000, endMs: 15_000 },
          { meetingId: 'm1', startMs: 0, endMs: 10_000 }, // touches, does not overlap
          { meetingId: 'm1', startMs: 31_000, endMs: 40_000 }
        ],
        target
      )
    ).toBe(4)
  })

  it('is null when no hit answers the query', () => {
    expect(firstRelevantRank([{ meetingId: 'm1', startMs: 20_000, endMs: 25_000 }], target)).toBe(
      null
    )
    expect(firstRelevantRank([], target)).toBe(null)
  })
})

describe('recallAt', () => {
  it('is the share of queries answered within the first k hits', () => {
    expect(recallAt([1, 5, 6, null], 5)).toBe(0.5)
    expect(recallAt([1, 5, 6, null], 10)).toBe(0.75)
    expect(recallAt([], 5)).toBe(0)
  })
})

describe('chooseMinSimilarity', () => {
  it('is the highest floor that loses at most one answered query in the first 10 hits', () => {
    expect(
      chooseMinSimilarity([
        { minSimilarity: 0, answeredAt10: 30 },
        { minSimilarity: 0.5, answeredAt10: 30 },
        { minSimilarity: 0.6, answeredAt10: 29 },
        { minSimilarity: 0.7, answeredAt10: 25 },
        { minSimilarity: 0.8, answeredAt10: 29 }
      ])
    ).toBe(0.6)
  })

  it('is the lowest floor when even that one loses queries', () => {
    expect(
      chooseMinSimilarity([
        { minSimilarity: 0.7, answeredAt10: 20 },
        { minSimilarity: 0.8, answeredAt10: 25 }
      ])
    ).toBe(0.7)
  })
})

const result = (overrides: Partial<RetrievalResult>): RetrievalResult => ({
  model: 'small',
  contextSegments: 1,
  minSimilarity: 0.8,
  recall: {
    words: { at5: 0.3, at10: 0.35 },
    meaning: { at5: 0.6, at10: 0.7 },
    hybrid: { at5: 0.65, at10: 0.75 }
  },
  offTopicHits: 2.5,
  modelBytes: 118_000_000,
  indexMsPerMeeting: 900,
  queryMs: 25,
  footprintBytes: 160_000_000,
  ...overrides
})
const hybrid = (at5: number, at10: number): RetrievalResult['recall'] => ({
  words: { at5: 0.3, at10: 0.35 },
  meaning: { at5: 0.5, at10: 0.6 },
  hybrid: { at5, at10 }
})

describe('pickRetrievalWinner', () => {
  it('is the best hybrid recall at 10, then at 5, then the least context', () => {
    const winner = pickRetrievalWinner([
      result({ contextSegments: 0, recall: hybrid(0.6, 0.7) }),
      result({ contextSegments: 2, recall: hybrid(0.7, 0.8) }),
      result({ contextSegments: 1, recall: hybrid(0.7, 0.8) }),
      result({ model: 'other', recall: hybrid(0.65, 0.8) })
    ])
    expect([winner.model, winner.contextSegments]).toEqual(['small', 1])
  })

  it('keeps a model under two thirds the size unless the larger one finds 5 points more', () => {
    const small = result({ model: 'small', recall: hybrid(0.6, 0.76) })
    const base = result({ model: 'base', modelBytes: 278_000_000, recall: hybrid(0.7, 0.8) })
    expect(pickRetrievalWinner([base, small]).model).toBe('small')

    const better = { ...base, recall: hybrid(0.7, 0.82) }
    expect(pickRetrievalWinner([better, small]).model).toBe('base')
  })

  it('refuses no results', () => {
    expect(() => pickRetrievalWinner([])).toThrow('No results')
  })
})

describe('renderRetrievalMarkdown', () => {
  it('reports every model and context, the winner and how it was picked', () => {
    const winner = result({})
    const markdown = renderRetrievalMarkdown({
      generatedAt: '2026-12-25T12:00:00.000Z',
      machine: 'Apple M5, 16 GB',
      os: 'macOS 26.6',
      whisperModel: 'ggml-large-v3-turbo-q5_0.bin',
      meetings: 8,
      segments: 150,
      queries: 42,
      offTopicQueries: 6,
      results: [
        winner,
        result({ model: 'base', contextSegments: 0, modelBytes: 278_000_000, queryMs: 61.4 })
      ],
      winner
    })
    expect(markdown).toContain('# Retrieval eval')
    expect(markdown).toContain('42 queries')
    expect(markdown).toContain(
      '| small | 1 | 0.80 | 30% / 35% | 60% / 70% | 65% / 75% | 2.5 | 118 MB | 900 ms | 25 ms | 160 MB |'
    )
    expect(markdown).toContain('| base | 0 |')
    expect(markdown).toContain('61 ms')
    expect(markdown).toContain(
      '**Winner: small, 1 Segment of context on each side, similarity floor 0.80.**'
    )
    expect(markdown).toMatch(/two thirds/)
  })
})
