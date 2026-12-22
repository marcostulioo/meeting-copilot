import { describe, expect, it } from 'vitest'
import type { Turn } from '../../evals/lib/der'
import { scoreSegmentLabels, type LabeledSegment } from '../../evals/lib/segment-labels'

const turn = (speaker: string, startMs: number, endMs: number): Turn => ({
  speaker,
  startMs,
  endMs
})
const segment = (speaker: string | null, startMs: number, endMs: number): LabeledSegment => ({
  speaker,
  startMs,
  endMs
})

const reference = [
  turn('ana', 0, 10_000),
  turn('bruno', 10_500, 20_000),
  turn('ana', 20_500, 30_000)
]

describe('scoreSegmentLabels', () => {
  it('counts every Segment right when each label stands for one voice, whatever it is called', () => {
    const segments = [
      segment('Speaker 2', 0, 5_000),
      segment('Speaker 2', 5_000, 10_000),
      segment('Speaker 1', 10_500, 20_000),
      segment('Speaker 2', 20_500, 30_000)
    ]
    expect(scoreSegmentLabels(segments, reference)).toEqual({
      segments: 4,
      correct: 4,
      unlabeled: 0
    })
  })

  it('maps each label to the voice it is right about most often, and counts the rest wrong', () => {
    // "Speaker 1" is Ana twice and Bruno once: it stands for Ana, so Bruno's Segment is wrong.
    const segments = [
      segment('Speaker 1', 0, 10_000),
      segment('Speaker 1', 10_500, 20_000),
      segment('Speaker 1', 20_500, 30_000)
    ]
    expect(scoreSegmentLabels(segments, reference)).toEqual({
      segments: 3,
      correct: 2,
      unlabeled: 0
    })
  })

  it('counts Segments left without a label as wrong, and reports how many there were', () => {
    const segments = [
      segment('Speaker 1', 0, 10_000),
      segment(null, 10_500, 20_000),
      segment('Speaker 1', 20_500, 30_000)
    ]
    expect(scoreSegmentLabels(segments, reference)).toEqual({
      segments: 3,
      correct: 2,
      unlabeled: 1
    })
  })

  it('judges a Segment across a change of voice by the voice that says most of it', () => {
    // 8 to 13 s: 2 s of Ana, 2.5 s of Bruno.
    const segments = [segment('Speaker 1', 0, 8_000), segment('Speaker 2', 8_000, 13_000)]
    expect(scoreSegmentLabels(segments, reference).correct).toBe(2)
  })

  it('does not score a Segment where nobody speaks in the reference', () => {
    const segments = [segment('Speaker 1', 0, 10_000), segment('Speaker 2', 40_000, 41_000)]
    expect(scoreSegmentLabels(segments, reference)).toEqual({
      segments: 1,
      correct: 1,
      unlabeled: 0
    })
  })
})
