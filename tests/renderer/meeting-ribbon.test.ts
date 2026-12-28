import { describe, expect, test } from 'vitest'
import type { Segment, Summary } from '../../src/engine/types'
import {
  markedMoments,
  meetingRibbon,
  tickName,
  tickPosition
} from '../../src/renderer/src/meeting-ribbon'

const segment = (id: number, speaker: string | null, startMs: number, endMs: number): Segment => ({
  id,
  channel: speaker === 'Me' ? 'microphone' : 'system',
  speaker,
  startMs,
  endMs,
  text: `segment ${id}`
})

const transcript: Segment[] = [
  segment(1, 'Ana', 0, 4_000),
  segment(2, 'Ana', 4_500, 8_000),
  segment(3, 'Bruno', 9_000, 13_000),
  segment(4, 'Ana', 14_000, 18_000),
  segment(5, 'Bruno', 40_000, 44_000)
]

const summary = (overrides: Partial<Summary> = {}): Summary => ({
  decisions: [],
  actionItems: [],
  openQuestions: [],
  provider: 'openrouter',
  model: 'deepseek/deepseek-v4.1-flash',
  createdAt: '2026-12-20T15:30:00.000Z',
  template: 'default',
  stale: false,
  ...overrides
})

const ribbonOf = (over: Partial<Parameters<typeof meetingRibbon>[0]> = {}) =>
  meetingRibbon({ transcript, summary: null, userNotes: '', durationMs: 60_000, ...over })

describe('the Meeting ribbon', () => {
  test('lays the Speaker turns on the whole Meeting, consecutive Segments of a Speaker as one band', () => {
    const ribbon = ribbonOf()

    expect(ribbon?.lengthMs).toBe(60_000)
    expect(ribbon?.turns).toEqual([
      { speaker: 'Ana', startMs: 0, endMs: 8_000 },
      { speaker: 'Bruno', startMs: 9_000, endMs: 13_000 },
      { speaker: 'Ana', startMs: 14_000, endMs: 18_000 },
      { speaker: 'Bruno', startMs: 40_000, endMs: 44_000 }
    ])
    expect(ribbon?.ticks).toEqual([])
  })

  test('is as long as the transcript when the Meeting has no duration or a shorter one', () => {
    expect(ribbonOf({ durationMs: null })?.lengthMs).toBe(44_000)
    expect(ribbonOf({ durationMs: 30_000 })?.lengthMs).toBe(44_000)
  })

  test('puts a tick where each claim takes its evidence, in time order', () => {
    const ribbon = ribbonOf({
      summary: summary({
        decisions: [{ text: 'Lançar na sexta', evidenceSegmentIds: [4, 2] }],
        actionItems: [
          {
            text: 'Preparar as notas',
            owner: 'Bruno',
            dueDate: null,
            evidenceSegmentIds: [3],
            done: false
          }
        ],
        openQuestions: [{ text: 'O suporte estará pronto?', evidenceSegmentIds: [5] }]
      })
    })

    expect(ribbon?.ticks).toEqual([
      {
        kind: 'decision',
        text: 'Lançar na sexta',
        atMs: 4_500,
        target: { segmentIds: [2, 4] }
      },
      {
        kind: 'action-item',
        text: 'Preparar as notas',
        atMs: 9_000,
        target: { segmentIds: [3] }
      },
      {
        kind: 'open-question',
        text: 'O suporte estará pronto?',
        atMs: 40_000,
        target: { segmentIds: [5] }
      }
    ])
  })

  test('leaves out the evidence the transcript no longer has, and a claim with none left', () => {
    const ribbon = ribbonOf({
      summary: summary({
        decisions: [
          { text: 'Partly gone', evidenceSegmentIds: [99, 3] },
          { text: 'All gone', evidenceSegmentIds: [98] },
          { text: 'Never cited', evidenceSegmentIds: [] }
        ]
      })
    })

    expect(ribbon?.ticks.map((t) => [t.text, t.target])).toEqual([
      ['Partly gone', { segmentIds: [3] }]
    ])
  })

  test('claims said at the same moment keep the Summary’s order', () => {
    const ribbon = ribbonOf({
      summary: summary({
        decisions: [{ text: 'A decision', evidenceSegmentIds: [3] }],
        openQuestions: [{ text: 'A question', evidenceSegmentIds: [3] }],
        actionItems: [
          { text: 'An action', owner: null, dueDate: null, evidenceSegmentIds: [3], done: false }
        ]
      })
    })

    expect(ribbon?.ticks.map((t) => t.kind)).toEqual(['decision', 'action-item', 'open-question'])
  })

  test('adds a tick for each moment the User marked, among the claims', () => {
    const ribbon = ribbonOf({
      summary: summary({ decisions: [{ text: 'Lançar', evidenceSegmentIds: [4] }] }),
      userNotes: 'Notes\n★ Marked at 0:10 good point\n★ Marked at 0:42'
    })

    expect(ribbon?.ticks).toEqual([
      { kind: 'marked-moment', text: 'good point', atMs: 10_000, target: { atMs: 10_000 } },
      expect.objectContaining({ kind: 'decision', atMs: 14_000 }),
      { kind: 'marked-moment', text: '', atMs: 42_000, target: { atMs: 42_000 } }
    ])
  })

  test('without Speakers it still shows the evidence, on a ribbon with no bands', () => {
    const unlabeled = transcript.map((s) => ({ ...s, speaker: null }))
    const ribbon = ribbonOf({
      transcript: unlabeled,
      summary: summary({ decisions: [{ text: 'Lançar', evidenceSegmentIds: [1] }] })
    })

    expect(ribbon?.turns).toEqual([])
    expect(ribbon?.ticks).toHaveLength(1)
  })

  test('there is none without a Final Transcript, whatever the Summary or the notes say', () => {
    expect(
      meetingRibbon({
        transcript: [],
        summary: summary({ decisions: [{ text: 'Lançar', evidenceSegmentIds: [1] }] }),
        userNotes: '★ Marked at 0:10',
        durationMs: 60_000
      })
    ).toBeNull()
  })

  test('there is none when nothing in it would show: no Speakers and no ticks', () => {
    const unlabeled = transcript.map((s) => ({ ...s, speaker: null }))
    expect(ribbonOf({ transcript: unlabeled })).toBeNull()
  })
})

describe('marked moments', () => {
  test('reads each "★ Marked at" line of the User Notes, with what the User wrote after it', () => {
    expect(
      markedMoments(
        '★ Marked at 0:05\nplain line\n  ★ Marked at 12:34 — pricing\n★ Marked at 1:02:03\nnot ★ Marked at 0:01'
      )
    ).toEqual([
      { atMs: 5_000, note: '' },
      { atMs: 754_000, note: 'pricing' },
      { atMs: 3_723_000, note: '' }
    ])
  })

  test('none in notes without marks', () => {
    expect(markedMoments('')).toEqual([])
    expect(markedMoments('Marked at 0:10')).toEqual([])
  })
})

describe('ticks', () => {
  test('sit at their moment on the ribbon, as a percentage of its width, kept on it', () => {
    expect(tickPosition(15_000, 60_000)).toBe(25)
    expect(tickPosition(90_000, 60_000)).toBe(100)
    expect(tickPosition(-5, 60_000)).toBe(0)
    expect(tickPosition(10, 0)).toBe(0)
  })

  test('are named by what they are, the claim and the time', () => {
    const at = (kind: Parameters<typeof tickName>[0]['kind'], text: string) =>
      tickName({ kind, text, atMs: 65_000, target: { atMs: 65_000 } })

    expect(at('decision', 'Lançar na sexta')).toBe('Decision: Lançar na sexta, at 1:05')
    expect(at('action-item', 'Preparar')).toBe('Action Item: Preparar, at 1:05')
    expect(at('open-question', 'Suporte?')).toBe('Open Question: Suporte?, at 1:05')
    expect(at('marked-moment', 'pricing')).toBe('Marked moment: pricing, at 1:05')
    expect(at('marked-moment', '')).toBe('Marked moment, at 1:05')
  })
})
