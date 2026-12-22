// Messages between the engine and the Speaker separation process. Types only, so the
// worker can import them without loading any engine code.

/** A stretch of audio said by one voice. `speaker` is a cluster id, stable only within one run. */
export interface SpeakerTurn {
  startMs: number
  endMs: number
  speaker: number
}

/** The one request a Speaker separation process gets. */
export interface DiarizationRequest {
  /** A 16 kHz mono 16-bit WAV file, and where its samples are (the engine reads the header). */
  wavPath: string
  samples: { byteOffset: number; byteLength: number; sampleRate: number }
  segmentationModelPath: string
  embeddingModelPath: string
  /** Clustering threshold: the Speaker count is unknown; larger means fewer Speakers. */
  threshold: number
  numThreads: number
}

/** Its one reply. */
export type DiarizationReply =
  { type: 'turns'; turns: SpeakerTurn[] } | { type: 'failed'; message: string }
