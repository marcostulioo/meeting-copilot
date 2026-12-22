import { describe, expect, it } from 'vitest'
import type { MeetingGroundTruth } from '../../evals/lib/ground-truth'
import {
  classifyFailure,
  dueDateCorrect,
  ownerCorrect,
  scoreSummary,
  type GeneratedItems
} from '../../evals/lib/summary-scoring'
import type { Segment } from '../../src/engine'
import { parseSummary } from '../../src/engine/summary-schema'

const truth: MeetingGroundTruth = {
  schemaVersion: 1,
  id: 'weekly',
  title: 'Semanal',
  language: 'pt-BR',
  audio: 'weekly.m4a',
  durationMs: 16_500,
  generatedWith: { generator: 'macOS say', os: 'macOS 26', voices: {} },
  speakers: [
    { id: 'ana', name: 'Ana', voice: 'Luciana', rate: 180 },
    { id: 'fabio', name: 'Fábio', voice: 'Reed', rate: 180 }
  ],
  turns: [
    { speaker: 'ana', text: 'Bom dia. O deploy fica para segunda.', startMs: 0, endMs: 4_000 },
    {
      speaker: 'fabio',
      text: 'Eu corrijo o bug do login até quarta.',
      startMs: 4_500,
      endMs: 9_000
    },
    { speaker: 'ana', text: 'E o Postgres 17, migra nessa sprint?', startMs: 9_500, endMs: 13_000 },
    { speaker: 'fabio', text: 'Não sei ainda.', startMs: 13_500, endMs: 16_000 }
  ],
  decisions: [{ text: 'O deploy fica para segunda-feira', evidenceTurns: [1] }],
  actionItems: [
    {
      text: 'Corrigir o bug do login',
      owner: 'fabio',
      dueDate: 'quarta-feira',
      evidenceTurns: [2]
    },
    { text: 'Avisar o suporte sobre o deploy', owner: null, dueDate: null, evidenceTurns: [1] }
  ],
  openQuestions: [{ text: 'O Postgres 17 será migrado nesta sprint?', evidenceTurns: [3, 4] }]
}

/** The Final Transcript as Whisper cut it: turns 3 and 4 in one Segment, times a little off. */
const segments: Segment[] = [
  { id: 11, channel: null, speaker: 'Speaker 1', startMs: 0, endMs: 4_100, text: '…' },
  { id: 12, channel: null, speaker: 'Speaker 2', startMs: 4_400, endMs: 9_100, text: '…' },
  { id: 13, channel: null, speaker: 'Speaker 1', startMs: 9_400, endMs: 16_100, text: '…' }
]

const perfect: GeneratedItems = {
  decisions: [{ text: 'Deploy adiado para segunda', evidenceSegmentIds: [11] }],
  actionItems: [
    {
      text: 'Fábio vai corrigir o bug de login',
      owner: 'Fabio',
      dueDate: 'quarta',
      evidenceSegmentIds: [12]
    },
    {
      text: 'Avisar o time de suporte sobre o deploy',
      owner: null,
      dueDate: null,
      evidenceSegmentIds: [11]
    }
  ],
  openQuestions: [{ text: 'O Postgres 17 vai ser migrado nesta sprint?', evidenceSegmentIds: [13] }]
}

describe('scoreSummary', () => {
  it('counts every expected item as found when the Summary has them all, with their evidence', () => {
    const score = scoreSummary(truth, segments, { ok: true, summary: perfect })
    expect(score).toMatchObject({
      meetingId: 'weekly',
      failure: null,
      decisions: { expected: 1, generated: 1, matched: 1 },
      actionItems: { expected: 2, generated: 2, matched: 2 },
      openQuestions: { expected: 1, generated: 1, matched: 1 },
      owner: { correct: 2, total: 2 },
      dueDate: { correct: 2, total: 2 },
      evidence: { correct: 4, total: 4 }
    })
  })

  it('counts items the Summary missed and items it made up', () => {
    const score = scoreSummary(truth, segments, {
      ok: true,
      summary: {
        decisions: [
          { text: 'Deploy adiado para segunda', evidenceSegmentIds: [11] },
          { text: 'Contratar mais uma pessoa para o time', evidenceSegmentIds: [12] }
        ],
        actionItems: [],
        openQuestions: []
      }
    })
    expect(score.decisions).toEqual({ expected: 1, generated: 2, matched: 1 })
    expect(score.actionItems).toEqual({ expected: 2, generated: 0, matched: 0 })
    expect(score.openQuestions).toEqual({ expected: 1, generated: 0, matched: 0 })
    expect(score.owner).toEqual({ correct: 0, total: 0 })
  })

  it('checks owner, due date and evidence of each found item', () => {
    const score = scoreSummary(truth, segments, {
      ok: true,
      summary: {
        ...perfect,
        actionItems: [
          // Right item, but the wrong owner and a due date nobody said; evidence elsewhere.
          {
            ...perfect.actionItems[0],
            owner: 'Ana',
            dueDate: '2027-01-06',
            evidenceSegmentIds: [13]
          },
          // An owner nobody named aloud.
          { ...perfect.actionItems[1], owner: 'Speaker 2' }
        ]
      }
    })
    expect(score.owner).toEqual({ correct: 0, total: 2 })
    expect(score.dueDate).toEqual({ correct: 1, total: 2 })
    expect(score.evidence).toEqual({ correct: 3, total: 4 })
    expect(score.matches.find((m) => m.expected === 'Corrigir o bug do login')).toMatchObject({
      category: 'actionItems',
      generated: 'Fábio vai corrigir o bug de login',
      evidenceValid: false,
      ownerCorrect: false,
      dueDateCorrect: false
    })
  })

  it('scores a failed Summary as finding nothing, and says why it failed', () => {
    const score = scoreSummary(truth, segments, {
      ok: false,
      reason: 'The summary provider returned invalid JSON: {"title"'
    })
    expect(score.failure).toEqual({
      kind: 'schema',
      reason: 'The summary provider returned invalid JSON: {"title"'
    })
    expect(score.decisions).toEqual({ expected: 1, generated: 0, matched: 0 })
    expect(score.actionItems).toEqual({ expected: 2, generated: 0, matched: 0 })
  })
})

describe('classifyFailure', () => {
  it.each([
    ['The summary provider returned invalid JSON: nope', 'schema'],
    ['The Summary does not match the expected shape: decisions must be a list', 'schema'],
    ['The Summary cites Segments that are not in this Meeting: 99', 'schema'],
    ['The summary provider answered HTTP 404: No endpoints found', 'provider'],
    ['The summary provider did not answer within 120 s', 'provider'],
    ['The summary provider returned no message: {}', 'provider']
  ])('%s → %s', (reason, kind) => {
    expect(classifyFailure(reason)).toBe(kind)
  })

  // Ties the classification to the engine's own messages, so rewording one cannot silently
  // turn schema failures into provider failures.
  it.each([
    ['not JSON', 'not json'],
    ['a wrong shape', JSON.stringify({ title: 'x' })],
    [
      'evidence citing unknown Segments',
      JSON.stringify({
        title: 'x',
        mainLanguage: 'portuguese',
        decisions: [{ text: 'y', evidenceSegmentIds: [99] }],
        actionItems: [],
        openQuestions: []
      })
    ]
  ])('classifies the engine’s rejection of %s as a schema failure', (_, content) => {
    expect(() => parseSummary(content, new Set([1]))).toThrow()
    let reason = ''
    try {
      parseSummary(content, new Set([1]))
    } catch (error) {
      reason = (error as Error).message
    }
    expect(classifyFailure(reason)).toBe('schema')
  })
})

describe('ownerCorrect', () => {
  it.each([
    ['fabio', 'Fábio', true],
    ['fabio', 'fabio', true],
    ['fabio', 'Fábio Souza', true],
    ['fabio', 'Ana', false],
    ['fabio', null, false],
    [null, null, true],
    [null, 'Ana', false]
  ])('expected %s, generated %s → %s', (expected, generated, correct) => {
    expect(ownerCorrect(expected, generated, truth)).toBe(correct)
  })
})

describe('dueDateCorrect', () => {
  it.each([
    ['quarta-feira', 'quarta', true],
    ['quarta-feira', 'Quarta-feira', true],
    ['hoje à tarde', 'hoje', true],
    ['semana que vem', 'próxima semana', true],
    ['próxima sexta-feira', 'sexta-feira que vem', true],
    ['fim da sprint', 'final da sprint', true],
    ['dia 15', '15', true],
    ['dia 15', 'dia 16', false],
    ['quarta-feira', 'sexta', false],
    // A shared word is not enough: the weekday, the week or the deadline must be the same.
    ['próxima sexta-feira', 'próxima segunda', false],
    ['semana que vem', 'essa semana', false],
    ['fim da sprint', 'fim do mês', false],
    ['essa semana', 'nesta semana', true],
    ['hoje à tarde', 'amanhã', false],
    ['quarta-feira', null, false],
    [null, 'amanhã', false],
    [null, null, true]
  ])('expected %s, generated %s → %s', (expected, generated, correct) => {
    expect(dueDateCorrect(expected, generated)).toBe(correct)
  })
})
