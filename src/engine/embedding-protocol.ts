// Messages between the engine and the embedding process (search by meaning). Types only, so the
// worker can import them without loading any engine code.

/** One request: turn texts into vectors. The process loads the model on the first one. */
export interface EmbeddingRequest {
  id: number
  /** The ONNX model and its Hugging Face tokenizer.json. */
  modelPath: string
  tokenizerPath: string
  /** Tokens the model reads per text; the rest of a longer text is left out. */
  maxTokens: number
  /** CPU threads ONNX Runtime may use. */
  threads: number
  texts: string[]
}

/** Its reply: one unit-length vector per text, in order, or why there are none. */
export type EmbeddingReply =
  | { id: number; type: 'vectors'; vectors: Float32Array[] }
  | { id: number; type: 'failed'; message: string }
