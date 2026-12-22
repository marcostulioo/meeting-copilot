// The part of sherpa-onnx-node (which ships no types) that Speaker separation uses.
declare module 'sherpa-onnx-node' {
  interface OfflineSpeakerDiarizationConfig {
    segmentation: { pyannote: { model: string }; numThreads?: number }
    embedding: { model: string; numThreads?: number }
    /** Unknown Speaker count: set `threshold` (larger means fewer Speakers). */
    clustering: { numClusters?: number; threshold?: number }
  }

  /** A diarization turn: times in seconds, `speaker` an integer cluster id. */
  interface SpeakerDiarizationSegment {
    start: number
    end: number
    speaker: number
  }

  class OfflineSpeakerDiarization {
    constructor(config: OfflineSpeakerDiarizationConfig)
    readonly sampleRate: number
    process(samples: Float32Array): SpeakerDiarizationSegment[]
  }

  const sherpa: { OfflineSpeakerDiarization: typeof OfflineSpeakerDiarization }
  export default sherpa
}
