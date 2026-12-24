import { describe, expect, it } from 'vitest'
import type { Channel } from '../../src/engine'
import {
  applyRule,
  engineOutcome,
  kindOf,
  margins,
  renderEchoMarkdown,
  similarities,
  sweep,
  type EchoMeetingRun,
  type EchoReport
} from '../../evals/lib/echo-report'

const rule = { minSimilarity: 0.6, minWords: 3, toleranceMs: 0 }
const said = (channel: Channel, startMs: number, endMs: number, text: string) => ({
  channel,
  startMs,
  endMs,
  text
})

/** The User says two things; the microphone also picks up Bruno once, and once badly. */
const run: EchoMeetingRun = {
  meeting: 'm',
  userSpeech: [
    { startMs: 0, endMs: 2_000, text: 'Bom dia, pessoal.', overlap: false },
    { startMs: 5_000, endMs: 6_000, text: 'Quem cuida do rollback?', overlap: true }
  ],
  othersSpeech: [
    {
      startMs: 3_000,
      endMs: 7_000,
      text: 'Vamos fazer o deploy na quarta-feira e quem cuida do rollback'
    }
  ],
  segments: [
    said('microphone', 0, 2_000, 'Bom dia, pessoal.'),
    said('system', 3_000, 7_000, 'Vamos fazer o deploy na quarta-feira e quem cuida do rollback'),
    said('microphone', 3_100, 4_900, 'Vamos fazer o deploy na quarta-feira'),
    said('microphone', 5_000, 6_000, 'Quem cuida do rollback?'),
    said('microphone', 6_100, 6_900, 'e o que')
  ]
}

describe('kindOf', () => {
  it('is the User when the User’s lines explain at least as many of its words as the others’', () => {
    const kind = (startMs: number, endMs: number, text: string) =>
      kindOf(said('microphone', startMs, endMs, text), run)

    expect(kind(0, 2_000, 'Bom dia, pessoal.')).toBe('user')
    expect(kind(3_100, 4_900, 'Vamos fazer o deploy na quarta-feira')).toBe('echo')
    // Both say it: a tie counts as the User's, so dropping it counts against the rule.
    expect(kind(5_000, 6_000, 'Quem cuida do rollback?')).toBe('user')
    // Only lines within a second of the Segment count.
    expect(kind(9_000, 10_000, 'Bom dia, pessoal.')).toBe('user')
    expect(kind(9_000, 10_000, 'Vamos fazer o deploy')).toBe('user')
    expect(kind(7_500, 8_000, 'Vamos fazer o deploy')).toBe('echo')
  })
})

describe('applyRule', () => {
  it('counts each kind of "Me" Segment, what the rule drops and the WER of "Me" before and after', () => {
    const outcome = applyRule([run], rule)

    expect(outcome).toMatchObject({
      userSegments: 2,
      echoSegments: 2,
      echoDropped: 1,
      userDropped: 1,
      userDroppedTexts: ['m: Quem cuida do rollback?']
    })
    // 7 words said; before: 7 + 3 inserted; after: the rollback question lost, "e o que" kept.
    expect(outcome.errorsBefore).toEqual({
      referenceWords: 7,
      substitutions: 0,
      deletions: 0,
      insertions: 10
    })
    expect(outcome.werBefore).toBeCloseTo(10 / 7)
    expect(outcome.errorsAfter).toEqual({
      referenceWords: 7,
      substitutions: 3,
      deletions: 1,
      insertions: 0
    })
  })
})

describe('engineOutcome', () => {
  it('counts the "Me" Segments the engine kept by kind, and the WER of "Me"', () => {
    const kept = { ...run, segments: run.segments.filter((s) => !s.text.startsWith('Vamos')) }

    const outcome = engineOutcome([kept])

    expect(outcome).toMatchObject({ userSegmentsKept: 2, echoSegmentsKept: 1 })
    expect(outcome.errors).toEqual({
      referenceWords: 7,
      substitutions: 0,
      deletions: 0,
      insertions: 3
    })
    expect(outcome.wer).toBeCloseTo(3 / 7)
  })
})

describe('similarities and margins', () => {
  it('scores every "Me" Segment and finds the closest calls on either side', () => {
    const samples = similarities([run], 0)

    expect(samples.map((s) => [s.kind, s.words, s.similarity])).toEqual([
      ['user', 3, 0],
      ['echo', 7, 1],
      ['user', 4, 1],
      ['echo', 3, 1 / 3]
    ])
    const { highestUser, echoAbove, echoTotal } = margins(samples, 3)
    expect(highestUser?.text).toBe('Quem cuida do rollback?')
    expect([echoAbove, echoTotal]).toEqual([0, 2])
    expect(
      margins(
        samples.filter((s) => s.kind === 'echo'),
        3
      )
    ).toMatchObject({
      highestUser: null,
      echoAbove: 2
    })
  })
})

describe('sweep', () => {
  it('adds up echo over the scenarios with echo and User Segments over all of them', () => {
    const rows = sweep(
      [
        { echo: true, runs: [run] },
        { echo: false, runs: [run] }
      ],
      [rule, { ...rule, minSimilarity: 1.1 }]
    )

    expect(rows.map((r) => [r.echoDropped, r.echoSegments, r.userDropped, r.userSegments])).toEqual(
      [
        [1, 2, 2, 4],
        [0, 2, 0, 4]
      ]
    )
  })
})

describe('renderEchoMarkdown', () => {
  const report: EchoReport = {
    generatedAt: '2026-12-24T10:00:00.000Z',
    commit: 'abc1234',
    machine: 'Apple M5, 16 GB',
    os: 'macOS 26.6.2 (25G83)',
    model: 'ggml-large-v3-turbo-q5_0.bin',
    meetings: 1,
    overlaps: 1,
    defaultRule: rule,
    scenarios: [
      {
        scenario: 'speakers',
        description: 'Speakers, echo -20 dB, 50 ms late',
        engine: engineOutcome([run]),
        rule: applyRule([run], rule)
      }
    ],
    sweep: sweep(
      [{ echo: true, runs: [run] }],
      [
        rule,
        { ...rule, minWords: 4 },
        { ...rule, minSimilarity: 1.1 },
        { ...rule, toleranceMs: 500 }
      ]
    ),
    margins: margins(similarities([run], 0), 3)
  }

  it('shows the scenarios, the User Segments dropped and the sweep with the default marked', () => {
    const markdown = renderEchoMarkdown(report)

    expect(markdown).toContain('at commit `abc1234`')
    expect(markdown).toContain(
      '| Speakers, echo -20 dB, 50 ms late | 2 / 2 | 1 of 2 | 1 of 2 | 142.9% (10 / 0) | 2 / 2 | 142.9% (10 / 0) |'
    )
    expect(markdown).toContain('- speakers: m: Quem cuida do rollback?')
    expect(markdown).toContain('out of 2) / User Segments dropped (over every scenario')
    expect(markdown).toContain('| Similarity ≥ | **3** words | 4 words |')
    expect(markdown).toContain('| **0.6** | 1 / 1 | 1 / 1 |')
    expect(markdown).toContain('| 1.1 | 0 / 0 | – |')
    expect(markdown).toContain('| 500 ms | 1 / 1 |')
    expect(markdown).toContain(
      'scores 1.00 ("Quem cuida do rollback?", m); 0 of the 2 echo Segments score above it.'
    )
  })

  it('says so when no Segment was scored', () => {
    const markdown = renderEchoMarkdown({
      ...report,
      scenarios: [],
      sweep: [],
      margins: { highestUser: null, echoAbove: 0, echoTotal: 0 }
    })

    expect(markdown).toContain("The default rule dropped none of the User's Segments.")
    expect(markdown).not.toContain('Time tolerance')
    expect(markdown).toContain('No User Segment was scored.')
  })
})
