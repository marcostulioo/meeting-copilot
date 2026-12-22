import { describe, expect, it } from 'vitest'
import {
  diarizationErrorRate,
  scoreDiarization,
  sumDiarizationErrors,
  type DiarizationErrors,
  type Turn
} from '../../evals/lib/der'

const turn = (speaker: string, startMs: number, endMs: number): Turn => ({
  speaker,
  startMs,
  endMs
})

describe('scoreDiarization', () => {
  it('finds no error when the hypothesis tells the voices apart under other names', () => {
    const reference = [turn('ana', 0, 4_000), turn('bruno', 4_500, 9_000)]
    const hypothesis = [turn('1', 0, 4_000), turn('0', 4_500, 9_000)]
    expect(scoreDiarization(reference, hypothesis, { collarMs: 0 })).toEqual({
      speechMs: 8_500,
      missedMs: 0,
      falseAlarmMs: 0,
      confusionMs: 0,
      referenceSpeakers: 2,
      hypothesisSpeakers: 2
    })
  })

  const errorsOf = (reference: Turn[], hypothesis: Turn[], collarMs = 0) => {
    const { missedMs, falseAlarmMs, confusionMs, speechMs } = scoreDiarization(
      reference,
      hypothesis,
      { collarMs }
    )
    return { speechMs, missedMs, falseAlarmMs, confusionMs }
  }

  it('counts speech found late as missed and speech that runs on as false alarm', () => {
    expect(errorsOf([turn('ana', 0, 10_000)], [turn('0', 2_000, 12_000)])).toEqual({
      speechMs: 10_000,
      missedMs: 2_000,
      falseAlarmMs: 2_000,
      confusionMs: 0
    })
  })

  it('counts speech given to the wrong voice as confusion, after the best mapping', () => {
    // Voice 0 runs 4 s into Bruno's turn: mapped to Ana (10 s together), it is wrong there.
    const reference = [turn('ana', 0, 10_000), turn('bruno', 10_000, 20_000)]
    const hypothesis = [turn('0', 0, 14_000), turn('1', 14_000, 20_000)]
    expect(errorsOf(reference, hypothesis)).toEqual({
      speechMs: 20_000,
      missedMs: 0,
      falseAlarmMs: 0,
      confusionMs: 4_000
    })
  })

  it('counts a voice split in two as confusion for the part not mapped to it', () => {
    const scored = scoreDiarization(
      [turn('ana', 0, 10_000)],
      [turn('0', 0, 6_000), turn('1', 6_000, 10_000)],
      { collarMs: 0 }
    )
    expect(scored.confusionMs).toBe(4_000)
    expect(scored.hypothesisSpeakers).toBe(2)
    expect(scored.referenceSpeakers).toBe(1)
  })

  it('counts two voices merged into one as confusion for the shorter one', () => {
    const reference = [turn('ana', 0, 7_000), turn('bruno', 7_000, 10_000)]
    expect(errorsOf(reference, [turn('0', 0, 10_000)]).confusionMs).toBe(3_000)
  })

  it('does not score audio within the collar of a reference boundary', () => {
    // The change of voice is placed 200 ms late: inside the 250 ms collar, so not an error.
    const reference = [turn('ana', 0, 10_000), turn('bruno', 10_000, 20_000)]
    const hypothesis = [turn('0', 0, 10_200), turn('1', 10_200, 20_000)]
    expect(errorsOf(reference, hypothesis, 0).confusionMs).toBe(200)
    expect(errorsOf(reference, hypothesis, 250)).toEqual({
      // 20 s less 250 ms at the start, 500 ms around the change and 250 ms at the end.
      speechMs: 19_000,
      missedMs: 0,
      falseAlarmMs: 0,
      confusionMs: 0
    })
  })

  it('still scores a voice invented in silence away from any reference boundary', () => {
    const reference = [turn('ana', 0, 5_000), turn('bruno', 15_000, 20_000)]
    const hypothesis = [turn('0', 0, 5_000), turn('2', 9_000, 11_000), turn('1', 15_000, 20_000)]
    expect(errorsOf(reference, hypothesis, 250).falseAlarmMs).toBe(2_000)
  })

  it('scores overlapped speech: both voices talking at once must be found', () => {
    // Ana and Bruno overlap from 5 to 10 s; the hypothesis only hears Ana.
    const reference = [turn('ana', 0, 10_000), turn('bruno', 5_000, 15_000)]
    expect(errorsOf(reference, [turn('0', 0, 10_000)])).toEqual({
      speechMs: 20_000,
      missedMs: 10_000,
      falseAlarmMs: 0,
      confusionMs: 0
    })
  })

  it('counts a voice once where its own turns overlap', () => {
    const hypothesis = [turn('0', 0, 10_000), turn('0', 3_000, 6_000)]
    expect(errorsOf([turn('ana', 0, 10_000)], hypothesis).falseAlarmMs).toBe(0)
  })

  it('misses everything when the hypothesis finds no voice', () => {
    expect(scoreDiarization([turn('ana', 0, 4_000)], [], { collarMs: 0 })).toMatchObject({
      missedMs: 4_000,
      hypothesisSpeakers: 0
    })
  })
})

describe('scoreDiarization with merges allowed', () => {
  // What is left once the User gives two Speakers that are the same person the same name.
  const merging = { collarMs: 0, allowMerges: true }

  it('forgives a voice split in two, since both halves can be named alike', () => {
    const hypothesis = [turn('0', 0, 6_000), turn('1', 6_000, 10_000)]
    expect(scoreDiarization([turn('ana', 0, 10_000)], hypothesis, merging).confusionMs).toBe(0)
  })

  it('still counts two voices merged into one, which no renaming can split', () => {
    const reference = [turn('ana', 0, 7_000), turn('bruno', 7_000, 10_000)]
    expect(scoreDiarization(reference, [turn('0', 0, 10_000)], merging).confusionMs).toBe(3_000)
  })

  it('maps each voice to the Speaker it agrees with longest', () => {
    // Voice 1 is mostly Bruno (4 s) and a little Ana (1 s): its second of Ana is confusion.
    const reference = [turn('ana', 0, 10_000), turn('bruno', 10_000, 14_000)]
    const hypothesis = [turn('0', 0, 9_000), turn('1', 9_000, 14_000)]
    expect(scoreDiarization(reference, hypothesis, merging).confusionMs).toBe(1_000)
  })

  it('maps a voice heard only in silence to nobody: all of it is false alarm', () => {
    const hypothesis = [turn('0', 0, 10_000), turn('1', 12_000, 13_000)]
    expect(scoreDiarization([turn('ana', 0, 10_000)], hypothesis, merging)).toMatchObject({
      falseAlarmMs: 1_000,
      confusionMs: 0
    })
    expect(scoreDiarization([], hypothesis, merging).falseAlarmMs).toBe(11_000)
  })
})

describe('diarizationErrorRate', () => {
  const errors = (overrides: Partial<DiarizationErrors>): DiarizationErrors => ({
    speechMs: 20_000,
    missedMs: 0,
    falseAlarmMs: 0,
    confusionMs: 0,
    ...overrides
  })

  it('divides missed, false alarm and confusion by the reference speech', () => {
    expect(
      diarizationErrorRate(errors({ missedMs: 1_000, falseAlarmMs: 500, confusionMs: 3_500 }))
    ).toBe(0.25)
  })

  it('is zero for no speech and no errors, and undefined for errors without speech', () => {
    expect(diarizationErrorRate(errors({ speechMs: 0 }))).toBe(0)
    expect(() => diarizationErrorRate(errors({ speechMs: 0, falseAlarmMs: 1 }))).toThrow(
      /undefined/
    )
  })
})

describe('sumDiarizationErrors', () => {
  it('pools the time of several recordings, so a long one weighs more', () => {
    const a = scoreDiarization([turn('ana', 0, 10_000)], [turn('0', 0, 8_000)], { collarMs: 0 })
    const b = scoreDiarization([turn('bia', 0, 30_000)], [turn('0', 0, 30_000)], { collarMs: 0 })
    const pooled = sumDiarizationErrors([a, b])
    expect(pooled).toMatchObject({ speechMs: 40_000, missedMs: 2_000 })
    expect(diarizationErrorRate(pooled)).toBe(0.05)
  })
})
