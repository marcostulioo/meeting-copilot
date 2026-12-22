// Entry point of the Speaker separation process: an Electron utilityProcess in the app, a
// Node child process in tests. It answers one request and is then killed, so the models and
// the voice embeddings computed from the audio live only in this process's memory and are
// never written anywhere (ADR 0004). A crash here never takes the app down.
//
// Keep this file thin and self-contained: it runs straight from source in tests (Node strips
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

/** The samples of a 16-bit PCM WAV as floats in [-1, 1]. sherpa-onnx's own reader rejects afconvert's header. */
function readSamples(wavPath: string, sampleRate: number): Float32Array {
  const wav = readFileSync(wavPath)
  let rate = 0
  for (let position = 12; position + 8 <= wav.length; ) {
    const id = wav.toString('ascii', position, position + 4)
    const size = wav.readUInt32LE(position + 4)
    if (id === 'fmt ') rate = wav.readUInt32LE(position + 12)
    if (id === 'data') {
      if (rate !== sampleRate) throw new Error(`Expected ${sampleRate} Hz audio, got ${rate} Hz`)
      const samples = new Float32Array(Math.floor(Math.min(size, wav.length - position - 8) / 2))
      for (let i = 0; i < samples.length; i++) {
        samples[i] = wav.readInt16LE(position + 8 + 2 * i) / 32768
      }
      return samples
    }
    position += 8 + size + (size % 2)
  }
  throw new Error('The WAV file has no audio data')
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
    const samples = readSamples(request.wavPath, diarization.sampleRate)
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
