// Entry point of the Speaker separation process: an Electron utilityProcess in the app, a
// Node child process in tests. It answers one request and is then killed, so the models and
// the voice embeddings computed from the audio live only in this process's memory and are
// never written anywhere (ADR 0004). A crash here never takes the app down.
//
// Keep this file thin (the engine parses the WAV header) and self-contained: it runs straight from source in tests (Node strips
// the types), so it imports only Node built-ins, sherpa-onnx and types.
import { readFileSync } from 'node:fs'
import sherpa from 'sherpa-onnx-node'
import type { DiarizationReply, DiarizationRequest } from './diarization-protocol'

/** Electron's channel to the parent in a utilityProcess; absent in a Node child process. */
interface ParentPort {
  once(event: 'message', listener: (event: { data: DiarizationRequest }) => void): void
  postMessage(message: DiarizationReply): void
}
const parentPort = (process as unknown as { parentPort?: ParentPort }).parentPort

function onRequest(handle: (request: DiarizationRequest) => void): void {
  if (parentPort) parentPort.once('message', (event) => handle(event.data))
  else process.once('message', (message) => handle(message as DiarizationRequest))
}

function reply(message: DiarizationReply): void {
  if (parentPort) parentPort.postMessage(message)
  else process.send?.(message)
}

/** The WAV's 16-bit samples as floats in [-1, 1]; the engine found where they are. */
function readSamples({ wavPath, samples }: DiarizationRequest): Float32Array {
  const wav = readFileSync(wavPath)
  const floats = new Float32Array(Math.floor(samples.byteLength / 2))
  for (let i = 0; i < floats.length; i++) {
    floats[i] = wav.readInt16LE(samples.byteOffset + 2 * i) / 32768
  }
  return floats
}

onRequest((request) => {
  try {
    const diarization = new sherpa.OfflineSpeakerDiarization({
      segmentation: {
        pyannote: { model: request.segmentationModelPath },
        numThreads: request.numThreads
      },
      embedding: { model: request.embeddingModelPath, numThreads: request.numThreads },
      clustering: { threshold: request.threshold }
    })
    if (diarization.sampleRate !== request.samples.sampleRate) {
      throw new Error(
        `Expected ${diarization.sampleRate} Hz audio, got ${request.samples.sampleRate} Hz`
      )
    }
    const samples = readSamples(request)
    const turns = diarization.process(samples).map((turn) => ({
      startMs: Math.round(turn.start * 1000),
      endMs: Math.round(turn.end * 1000),
      speaker: turn.speaker
    }))
    reply({ type: 'turns', turns })
  } catch (error) {
    reply({ type: 'failed', message: error instanceof Error ? error.message : String(error) })
  }
})
