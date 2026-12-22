// PROTOTYPE (throwaway). AudioWorklet: downmix to mono, resample sampleRate -> 16 kHz, emit Int16 frames of 100 ms.
// Resampling is a box-filter average over each output sample's input span: crude anti-aliasing, fine for speech.
const OUT_RATE = 16000;
const FRAME = 1600; // 100 ms at 16 kHz

class Pcm16k extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / OUT_RATE; // input samples per output sample (3 at 48 kHz)
    this.acc = 0; this.accN = 0; this.pos = 0;
    this.frame = new Int16Array(FRAME); this.n = 0;
    this.out = null;
    this.port.onmessage = (e) => { this.out = e.data.port; };
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const len = input[0].length;
    for (let i = 0; i < len; i++) {
      let m = 0;
      for (let c = 0; c < input.length; c++) m += input[c][i];
      m /= input.length;
      this.acc += m; this.accN++; this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.acc / this.accN));
        this.acc = 0; this.accN = 0;
        this.frame[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
        if (this.n === FRAME) {
          // MessagePortMain drops transferred ArrayBuffers (arrive as null), so post a structured-clone copy.
          if (this.out) this.out.postMessage(this.frame);
          this.frame = new Int16Array(FRAME); this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm16k', Pcm16k);
