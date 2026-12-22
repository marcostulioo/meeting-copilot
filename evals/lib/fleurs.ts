// FLEURS (Google, CC BY 4.0): read speech of Wikipedia sentences, used as the public
// Portuguese set for WER. https://huggingface.co/datasets/google/fleurs

export interface FleursRecording {
  /** Several recordings (by different people) share a sentence id. */
  sentenceId: string
  file: string
  /** The sentence as written, with case, punctuation and digits: the WER reference. */
  reference: string
  gender: string
  durationMs: number
}

/** FLEURS audio is 16 kHz. */
const SAMPLE_RATE = 16_000

/**
 * Parses a FLEURS split's TSV (id, file name, raw transcription, normalized transcription,
 * characters, number of samples, gender) into recordings by file name.
 */
export function parseFleursTsv(tsv: string): Map<string, FleursRecording> {
  const recordings = new Map<string, FleursRecording>()
  for (const line of tsv.split('\n')) {
    if (!line.trim()) continue
    const [sentenceId, file, reference, , , samples, gender] = line.split('\t')
    recordings.set(file, {
      sentenceId,
      file,
      reference,
      gender,
      durationMs: Math.round((Number(samples) * 1000) / SAMPLE_RATE)
    })
  }
  return recordings
}

/**
 * Picks recordings as an archive offers them, one per sentence, until `count` are picked.
 * The archive's order is fixed for a pinned revision, so the subset is reproducible.
 */
export class FleursSelection {
  readonly picked: FleursRecording[] = []
  private readonly sentences = new Set<string>()

  constructor(
    private readonly recordings: Map<string, FleursRecording>,
    private readonly count: number
  ) {}

  get complete(): boolean {
    return this.picked.length >= this.count
  }

  /** Offers an archive entry ("test/<file>.wav"); returns its recording if it was picked. */
  offer(entryName: string): FleursRecording | undefined {
    const recording = this.recordings.get(entryName.split('/').pop() ?? entryName)
    if (!recording || this.complete || this.sentences.has(recording.sentenceId)) return undefined
    this.sentences.add(recording.sentenceId)
    this.picked.push(recording)
    return recording
  }
}
