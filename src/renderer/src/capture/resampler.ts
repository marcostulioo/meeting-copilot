/** The engine takes live audio as 16 kHz mono 16-bit PCM, whisper-server's format. */
export const OUTPUT_RATE = 16_000
/** Samples per frame posted to the main process: 100 ms at 16 kHz. */
export const FRAME_SAMPLES = 1_600

/**
 * Turns the AudioWorklet's render quanta (Float32, one array per input channel, at the
 * AudioContext's rate, usually 48 kHz) into 100 ms frames of 16 kHz mono Int16 samples.
 *
 * Each output sample is the average of the input samples it spans (a box filter): a crude
 * low-pass, enough to keep speech from aliasing, with no FFT or filter design. The input span
 * may be fractional (44.1 kHz → 2.756 samples), so the position carries over between output
 * samples and the output rate is exact on average.
 */
export class Pcm16kFramer {
  /** Input samples per output sample, e.g. 3 at 48 kHz. */
  private readonly ratio: number
  private sum = 0
  private count = 0
  private position = 0
  private frame = new Int16Array(FRAME_SAMPLES)
  private filled = 0

  constructor(
    inputRate: number,
    private readonly onFrame: (frame: Int16Array) => void
  ) {
    this.ratio = inputRate / OUTPUT_RATE
  }

  /** One render quantum: an array of samples per input channel, all the same length. */
  push(channels: Float32Array[]): void {
    if (channels.length === 0) return
    const length = channels[0].length
    for (let i = 0; i < length; i++) {
      let mono = 0
      for (const channel of channels) mono += channel[i]
      this.sum += mono / channels.length
      this.count++
      this.position++
      if (this.position >= this.ratio) {
        this.position -= this.ratio
        this.emit(this.sum / this.count)
        this.sum = 0
        this.count = 0
      }
    }
  }

  private emit(value: number): void {
    const clipped = Math.max(-1, Math.min(1, value))
    // Exact zeros stay zero: digital silence is how a missing permission shows up.
    this.frame[this.filled++] = Math.round(clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff)
    if (this.filled === FRAME_SAMPLES) {
      this.onFrame(this.frame)
      this.frame = new Int16Array(FRAME_SAMPLES)
      this.filled = 0
    }
  }
}
