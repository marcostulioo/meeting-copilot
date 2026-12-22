import type { FleursRecording } from '../lib/fleurs'

/** Where the FLEURS subset comes from, and the terms it is used under. */
export const FLEURS_SOURCE = {
  dataset: 'FLEURS (google/fleurs), config pt_br, test split',
  baseUrl: 'https://huggingface.co/datasets/google/fleurs',
  /** Pinned, so the archive's order (and the subset picked from it) never changes. */
  revision: '70bb2e84b976b7e960aa89f1c648e09c59f894dd',
  license: 'CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)',
  attribution:
    'Conneau et al., "FLEURS: Few-shot Learning Evaluation of Universal Representations of Speech", ' +
    '2022 (https://arxiv.org/abs/2205.12446). Audio not modified; not committed to this repo.'
}

export interface FleursManifest {
  dataset: string
  baseUrl: string
  revision: string
  license: string
  attribution: string
  clips: (FleursRecording & { sha256: string })[]
}
