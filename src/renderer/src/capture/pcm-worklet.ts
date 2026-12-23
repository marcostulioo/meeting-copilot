// AudioWorklet processor of one Channel: runs on the audio rendering thread, turns each render
// quantum into 16 kHz mono Int16 frames (Pcm16kFramer) and posts them straight to the main
// process on the MessagePort it is given, so no frame goes through the page's main thread.
// Thin glue over the tested framer; excluded from coverage like the other entry files.
import { Pcm16kFramer } from './resampler'

// The AudioWorkletGlobalScope's globals, which TypeScript's DOM library doesn't declare.
declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}
declare function registerProcessor(name: string, processor: unknown): void

class Pcm16kProcessor extends AudioWorkletProcessor {
  private toMain: MessagePort | undefined
  private readonly framer = new Pcm16kFramer(sampleRate, (frame) => {
    // Posted as a copy: MessagePortMain delivers transferred ArrayBuffers as null.
    this.toMain?.postMessage(frame)
  })

  constructor() {
    super()
    this.port.onmessage = (event: MessageEvent<{ port: MessagePort }>) => {
      this.toMain = event.data.port
    }
  }

  process(inputs: Float32Array[][]): boolean {
    const [input] = inputs
    if (input) this.framer.push(input)
    // Keep the processor alive for as long as the graph pulls it.
    return true
  }
}

registerProcessor('pcm16k', Pcm16kProcessor)
