// Entry point of the embedding process (search by meaning): an Electron utilityProcess in the
// app, a Node child process in tests. It turns texts into vectors with a small multilingual
// model (ONNX Runtime on the CPU) and stays up while the engine sends it work; the engine stops
// it after a minute without any, or at once when a Meeting starts. A crash here never takes the
// app down.
//
// Keep this file thin and self-contained: it runs straight from source in tests (Node strips the
// types), so it imports only Node built-ins, onnxruntime-node, types and the two self-contained
// modules below (with their .ts extension).
import { readFileSync, statSync } from 'node:fs'
import * as ort from 'onnxruntime-node'
import type { EmbeddingReply, EmbeddingRequest } from './embedding-protocol'
import { writeExternalDataGraph } from './onnx-external-data.ts'
import { UnigramTokenizer } from './unigram-tokenizer.ts'

/** Electron's channel to the parent in a utilityProcess; absent in a Node child process. */
interface ParentPort {
  on(event: 'message', listener: (event: { data: EmbeddingRequest }) => void): void
  postMessage(message: EmbeddingReply): void
}
const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort

function onRequest(handle: (request: EmbeddingRequest) => void): void {
  if (parentPort) parentPort.on('message', (event) => handle(event.data))
  else process.on('message', (message) => handle(message as EmbeddingRequest))
}

function reply(message: EmbeddingReply): void {
  if (parentPort) parentPort.postMessage(message)
  else process.send?.(message)
}

/** Texts embedded together: enough to keep the CPU busy, few enough to answer a search fast. */
const BATCH = 16

interface Model {
  session: ort.InferenceSession
  tokenizer: UnigramTokenizer
  withTokenTypes: boolean
}
let loading: Promise<Model> | undefined

/**
 * Loads the model once. ONNX Runtime opens a copy of its graph whose weights point back into the
 * model file (see onnx-external-data.ts), so it maps them from disk instead of copying them:
 * ~150 MB less memory. The copy (a few hundred KB) is made next to the model the first time.
 */
function load({ modelPath, tokenizerPath, threads }: EmbeddingRequest): Promise<Model> {
  loading ??= (async () => {
    const graphPath = modelPath.replace(/\.onnx$/, '') + '.graph.onnx'
    if (!isNewer(graphPath, modelPath)) writeExternalDataGraph(modelPath, graphPath)
    const session = await ort.InferenceSession.create(graphPath, {
      intraOpNumThreads: threads,
      interOpNumThreads: 1,
      graphOptimizationLevel: 'all'
    })
    const tokenizer = UnigramTokenizer.fromTokenizerJson(readFileSync(tokenizerPath))
    return { session, tokenizer, withTokenTypes: session.inputNames.includes('token_type_ids') }
  })()
  return loading
}

function isNewer(path: string, than: string): boolean {
  try {
    return statSync(path).mtimeMs >= statSync(than).mtimeMs
  } catch {
    return false
  }
}

/** Mean of the token vectors (padding left out), scaled to unit length. */
async function embedBatch(
  model: Model,
  texts: string[],
  maxTokens: number
): Promise<Float32Array[]> {
  const encoded = texts.map((text) => model.tokenizer.encode(text, maxTokens))
  const length = Math.max(...encoded.map((ids) => ids.length))
  const ids = new BigInt64Array(texts.length * length)
  const mask = new BigInt64Array(texts.length * length)
  encoded.forEach((tokens, row) =>
    tokens.forEach((id, column) => {
      ids[row * length + column] = BigInt(id)
      mask[row * length + column] = 1n
    })
  )
  const dims = [texts.length, length]
  const feeds: Record<string, ort.Tensor> = {
    input_ids: new ort.Tensor('int64', ids, dims),
    attention_mask: new ort.Tensor('int64', mask, dims)
  }
  if (model.withTokenTypes) {
    feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(ids.length), dims)
  }
  const output = (await model.session.run(feeds))[model.session.outputNames[0]]
  const hidden = output.data as Float32Array
  const size = output.dims[2]
  return encoded.map((tokens, row) => {
    const vector = new Float32Array(size)
    for (let column = 0; column < tokens.length; column++) {
      const offset = (row * length + column) * size
      for (let d = 0; d < size; d++) vector[d] += hidden[offset + d]
    }
    let norm = 0
    for (let d = 0; d < size; d++) norm += vector[d] * vector[d]
    norm = Math.sqrt(norm) || 1
    for (let d = 0; d < size; d++) vector[d] /= norm
    return vector
  })
}

// Requests are answered one at a time, in order.
let queue = Promise.resolve()
onRequest((request) => {
  queue = queue.then(async () => {
    try {
      const model = await load(request)
      const vectors: Float32Array[] = []
      for (let i = 0; i < request.texts.length; i += BATCH) {
        vectors.push(
          ...(await embedBatch(model, request.texts.slice(i, i + BATCH), request.maxTokens))
        )
      }
      reply({ id: request.id, type: 'vectors', vectors })
    } catch (error) {
      reply({
        id: request.id,
        type: 'failed',
        message: error instanceof Error ? error.message : String(error)
      })
    }
  })
})
