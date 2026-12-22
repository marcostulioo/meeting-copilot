// Diarization error rate (DER): how much of the speech a Speaker separation attributes to the
// wrong voice, misses, or invents, scored the way NIST's md-eval and pyannote.metrics do.
import { maximumWeightMatching } from './matching'

/** A stretch of audio said by one voice. */
export interface Turn {
  speaker: string
  startMs: number
  endMs: number
}

/** The time a hypothesis got wrong against a reference, in milliseconds of scored audio. */
export interface DiarizationErrors {
  /** Reference speech scored (each voice counts, so overlapped speech counts twice): the denominator. */
  speechMs: number
  /** Reference speech the hypothesis gave to nobody. */
  missedMs: number
  /** Hypothesis speech where the reference has nobody (or fewer voices). */
  falseAlarmMs: number
  /** Speech given to a voice other than the one mapped to the reference Speaker. */
  confusionMs: number
}

/** A hypothesis scored against its reference. */
export interface DiarizationScore extends DiarizationErrors {
  /** Distinct Speakers in the reference and in the hypothesis. */
  referenceSpeakers: number
  hypothesisSpeakers: number
}

export interface ScoringOptions {
  /**
   * Audio this close to a reference turn's start or end is not scored, on both sides of the
   * boundary, since nobody can place a boundary to the millisecond. The usual collar is 250 ms.
   */
  collarMs: number
}

/** A stretch of time in which the same voices speak, on each side. */
interface Piece {
  durationMs: number
  reference: string[]
  hypothesis: string[]
}

const speakersOf = (turns: Turn[]): string[] => [...new Set(turns.map((t) => t.speaker))].sort()

/** Voices speaking at a moment, without repeats (a voice's own turns may overlap). */
const activeAt = (turns: Turn[], atMs: number): string[] => [
  ...new Set(turns.filter((t) => t.startMs <= atMs && atMs < t.endMs).map((t) => t.speaker))
]

/**
 * Cuts the timeline at every turn boundary, so within each piece nobody starts or stops, and
 * drops the pieces inside a collar.
 */
function scoredPieces(reference: Turn[], hypothesis: Turn[], collarMs: number): Piece[] {
  const collars = reference
    .flatMap((t) => [t.startMs, t.endMs])
    .map((b) => [b - collarMs, b + collarMs])
  const cuts = [
    ...new Set([
      ...[...reference, ...hypothesis].flatMap((t) => [t.startMs, t.endMs]),
      ...collars.flat()
    ])
  ].sort((a, b) => a - b)
  const pieces: Piece[] = []
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [start, end] = [cuts[i], cuts[i + 1]]
    const middle = (start + end) / 2
    if (collars.some(([from, to]) => from <= middle && middle < to)) continue
    pieces.push({
      durationMs: end - start,
      reference: activeAt(reference, middle),
      hypothesis: activeAt(hypothesis, middle)
    })
  }
  return pieces
}

/**
 * Scores a hypothesis against the reference after mapping each hypothesis voice to at most one
 * reference Speaker, the mapping that makes them agree the longest (as md-eval does). Overlapped
 * speech is scored: where two reference voices speak at once, both must be found.
 */
export function scoreDiarization(
  reference: Turn[],
  hypothesis: Turn[],
  { collarMs }: ScoringOptions
): DiarizationScore {
  const pieces = scoredPieces(reference, hypothesis, collarMs)
  const referenceSpeakers = speakersOf(reference)
  const hypothesisSpeakers = speakersOf(hypothesis)

  // How long each pair of voices speaks at the same time, over the scored audio.
  const together = referenceSpeakers.map(() => hypothesisSpeakers.map(() => 0))
  for (const piece of pieces) {
    for (const r of piece.reference) {
      for (const h of piece.hypothesis) {
        together[referenceSpeakers.indexOf(r)][hypothesisSpeakers.indexOf(h)] += piece.durationMs
      }
    }
  }
  const mapping = new Map(
    maximumWeightMatching(together).map(([r, h]) => [hypothesisSpeakers[h], referenceSpeakers[r]])
  )

  const errors = { speechMs: 0, missedMs: 0, falseAlarmMs: 0, confusionMs: 0 }
  for (const { durationMs, reference: refs, hypothesis: hyps } of pieces) {
    const correct = hyps.filter((h) => refs.includes(mapping.get(h) ?? '')).length
    errors.speechMs += refs.length * durationMs
    errors.missedMs += Math.max(0, refs.length - hyps.length) * durationMs
    errors.falseAlarmMs += Math.max(0, hyps.length - refs.length) * durationMs
    errors.confusionMs += (Math.min(refs.length, hyps.length) - correct) * durationMs
  }
  return {
    ...errors,
    referenceSpeakers: referenceSpeakers.length,
    hypothesisSpeakers: hypothesisSpeakers.length
  }
}

/** (missed + false alarm + confusion) ÷ reference speech. Can exceed 100%. */
export function diarizationErrorRate(errors: DiarizationErrors): number {
  const wrongMs = errors.missedMs + errors.falseAlarmMs + errors.confusionMs
  if (errors.speechMs === 0) {
    if (wrongMs === 0) return 0
    throw new Error('DER is undefined for a reference without speech')
  }
  return wrongMs / errors.speechMs
}

/** The errors of several recordings added up: their DER pools all their speech. */
export function sumDiarizationErrors(all: DiarizationErrors[]): DiarizationErrors {
  return all.reduce(
    (total, e) => ({
      speechMs: total.speechMs + e.speechMs,
      missedMs: total.missedMs + e.missedMs,
      falseAlarmMs: total.falseAlarmMs + e.falseAlarmMs,
      confusionMs: total.confusionMs + e.confusionMs
    }),
    { speechMs: 0, missedMs: 0, falseAlarmMs: 0, confusionMs: 0 }
  )
}
