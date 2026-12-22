import { describe, expect, it } from 'vitest'
import {
  lowestDerThreshold,
  renderDerMarkdown,
  summarizeThreshold,
  type MeetingSeparation,
  type ThresholdSummary
} from '../../evals/lib/der-report'

const meeting = (overrides: Partial<MeetingSeparation>): MeetingSeparation => ({
  id: 'meeting',
  durationMs: 60_000,
  separationMs: 3_000,
  score: {
    speechMs: 50_000,
    missedMs: 0,
    falseAlarmMs: 0,
    confusionMs: 0,
    referenceSpeakers: 2,
    hypothesisSpeakers: 2
  },
  scoreWithoutCollar: { speechMs: 52_000, missedMs: 0, falseAlarmMs: 0, confusionMs: 0 },
  scoreAfterMerges: { speechMs: 50_000, missedMs: 0, falseAlarmMs: 0, confusionMs: 0 },
  segmentLabels: { segments: 10, correct: 10, unlabeled: 0 },
  ...overrides
})

describe('summarizeThreshold', () => {
  it('pools the speech, Segments and audio of every meeting', () => {
    const summary = summarizeThreshold(0.6, [
      meeting({
        id: 'a',
        durationMs: 60_000,
        separationMs: 3_000,
        score: {
          speechMs: 50_000,
          missedMs: 1_000,
          falseAlarmMs: 1_000,
          confusionMs: 3_000,
          referenceSpeakers: 3,
          hypothesisSpeakers: 2
        },
        scoreWithoutCollar: {
          speechMs: 52_000,
          missedMs: 2_000,
          falseAlarmMs: 2_000,
          confusionMs: 3_000
        },
        scoreAfterMerges: {
          speechMs: 50_000,
          missedMs: 1_000,
          falseAlarmMs: 1_000,
          confusionMs: 0
        },
        segmentLabels: { segments: 10, correct: 7, unlabeled: 1 }
      }),
      meeting({
        id: 'b',
        durationMs: 120_000,
        separationMs: 3_000,
        score: {
          speechMs: 150_000,
          missedMs: 0,
          falseAlarmMs: 0,
          confusionMs: 5_000,
          referenceSpeakers: 2,
          hypothesisSpeakers: 2
        },
        scoreWithoutCollar: { speechMs: 148_000, missedMs: 0, falseAlarmMs: 0, confusionMs: 5_000 },
        scoreAfterMerges: { speechMs: 150_000, missedMs: 0, falseAlarmMs: 0, confusionMs: 0 },
        segmentLabels: { segments: 30, correct: 30, unlabeled: 1 }
      })
    ])
    expect(summary).toEqual({
      threshold: 0.6,
      meetings: 2,
      // (1 + 1 + 3 + 5) s wrong of 200 s of speech.
      der: 0.05,
      missed: 0.005,
      falseAlarm: 0.005,
      confusion: 0.04,
      // (2 + 2 + 3 + 5) s of 200 s.
      derWithoutCollar: 0.06,
      // (1 + 1) s of 200 s: meeting b's confusion is a split voice.
      derAfterMerges: 0.01,
      exactSpeakerCount: 1,
      tooFewSpeakers: 1,
      tooManySpeakers: 0,
      speakerCountError: 0.5,
      labelAccuracy: 37 / 40,
      unlabeledShare: 2 / 40,
      realTimeFactor: 6_000 / 180_000
    })
  })
})

describe('lowestDerThreshold', () => {
  const summary = (threshold: number, der: number, speakerCountError = 0): ThresholdSummary => ({
    ...summarizeThreshold(threshold, [meeting({})]),
    der,
    speakerCountError
  })

  it('picks the threshold with the lowest DER', () => {
    expect(lowestDerThreshold([summary(0.4, 0.1), summary(0.5, 0.05), summary(0.6, 0.08)])).toBe(
      0.5
    )
  })

  it('refuses an empty sweep', () => {
    expect(() => lowestDerThreshold([])).toThrow(/no threshold/)
  })

  it('breaks a tie in DER, as shown to a tenth of a point, by the Speaker count error', () => {
    expect(
      lowestDerThreshold([summary(0.5, 0.0501, 0.5), summary(0.6, 0.0504, 0.25), summary(0.7, 0.2)])
    ).toBe(0.6)
  })
})

describe('renderDerMarkdown', () => {
  const separation = (
    id: string,
    referenceSpeakers: number,
    hypothesisSpeakers: number,
    confusionMs: number
  ): MeetingSeparation =>
    meeting({
      id,
      durationMs: 90_000,
      separationMs: 4_500,
      score: {
        speechMs: 80_000,
        missedMs: 0,
        falseAlarmMs: 0,
        confusionMs,
        referenceSpeakers,
        hypothesisSpeakers
      },
      scoreWithoutCollar: { speechMs: 82_000, missedMs: 820, falseAlarmMs: 0, confusionMs },
      // A merge is never forgiven; here every confusion is one.
      scoreAfterMerges: { speechMs: 80_000, missedMs: 0, falseAlarmMs: 0, confusionMs },
      segmentLabels: { segments: 20, correct: 20 - confusionMs / 4_000, unlabeled: 0 }
    })
  const runs = [
    { threshold: 0.5, meetings: [separation('a', 3, 2, 16_000), separation('b', 2, 2, 0)] },
    { threshold: 0.6, meetings: [separation('a', 3, 3, 8_000), separation('b', 2, 2, 0)] }
  ]

  it('renders the sweep, the end-to-end check and each meeting', () => {
    const markdown = renderDerMarkdown({
      generatedAt: '2026-12-22T20:00:00.000Z',
      commit: 'abc1234',
      machine: 'Apple M5, 16 GB',
      os: 'macOS 26.6.2 (25G83)',
      collarMs: 250,
      whisperModel: 'ggml-large-v3-turbo-q5_0.bin',
      engineDefault: 0.5,
      lowestDer: 0.6,
      caveat: 'Two voices come from one synthesizer.',
      meetings: [
        { id: 'a', durationMs: 90_000, speakers: 3, voices: ['Luciana', 'Reed', 'Flo'] },
        { id: 'b', durationMs: 90_000, speakers: 2, voices: ['Eddy', 'Sandy'] }
      ],
      endToEnd: { threshold: 0.5, segments: 40, correct: 36, unlabeled: 1 },
      summaries: runs.map((r) => summarizeThreshold(r.threshold, r.meetings)),
      runs
    })
    expect(markdown).toBe(`# Diarization eval results

Generated by \`npm run eval:der\` on 2026-12-22 at commit \`abc1234\`, on Apple M5, 16 GB with macOS 26.6.2 (25G83).
2 synthetic meetings, 3.0 min of audio, 5 Speakers in all. DER is scored with a 250 ms collar around each reference turn boundary, with overlapped speech scored (the meetings have none). Segments are transcribed by ggml-large-v3-turbo-q5_0.bin and labeled as the engine labels them.
"DER after merges" maps each voice found to the Speaker it agrees with longest, even if another voice maps there too: the error left once the User gives the voices that are one person the same name. Merged Speakers are never forgiven.

Caveat: Two voices come from one synthesizer.

| Threshold | DER | Missed | False alarm | Confusion | DER without collar | DER after merges | Exact Speaker count | Too few / too many | Speaker count error | Segments right | Segments unlabeled | Real-time factor |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0.5 (default) | 10.0% | 0.0% | 0.0% | 10.0% | 10.8% | 10.0% | 1/2 | 1 / 0 | 0.50 | 90.0% | 0.0% | 0.050 |
| 0.6 (lowest DER) | 5.0% | 0.0% | 0.0% | 5.0% | 5.9% | 5.0% | 2/2 | 0 / 0 | 0.00 | 95.0% | 0.0% | 0.050 |

## End to end

Imported through the Meeting engine at its default threshold (0.5): 36 of 40 Segments got the right Speaker (90.0%), 1 was left without one.

## DER per meeting

Voices found in parentheses.

| Meeting | Speakers | Voices | 0.5 | 0.6 |
| --- | ---: | --- | ---: | ---: |
| a | 3 | Luciana, Reed, Flo | 20.0% (2) | 10.0% (3) |
| b | 2 | Eddy, Sandy | 0.0% (2) | 0.0% (2) |
`)
  })

  it('shows a dash for a meeting a threshold has no result for, and plural unlabeled Segments', () => {
    const markdown = renderDerMarkdown({
      generatedAt: '2026-12-22T20:00:00.000Z',
      commit: 'abc1234',
      machine: 'Apple M5, 16 GB',
      os: 'macOS',
      collarMs: 250,
      whisperModel: 'ggml-small.bin',
      engineDefault: 0.5,
      lowestDer: 0.5,
      caveat: 'None.',
      meetings: [{ id: 'a', durationMs: 90_000, speakers: 3, voices: ['Luciana', 'Reed', 'Flo'] }],
      endToEnd: { threshold: 0.5, segments: 20, correct: 16, unlabeled: 3 },
      summaries: [summarizeThreshold(0.5, [separation('a', 3, 3, 0)])],
      runs: [
        { threshold: 0.5, meetings: [separation('a', 3, 3, 0)] },
        { threshold: 0.6, meetings: [] }
      ]
    })
    expect(markdown).toContain('| 0.5 (default, lowest DER) |')
    expect(markdown).toContain('3 were left without one.')
    expect(markdown).toContain('| a | 3 | Luciana, Reed, Flo | 0.0% (3) | – |')
  })
})
