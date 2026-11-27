// AudioWorklet processor for Veyra voice calls over Mumble.
// Captures the mic stream, resamples to 48 kHz mono Float32 (the rate Mumble
// expects), applies a high-pass + soft clip, and emits 20 ms frames
// (960 samples) to the main thread, which writes them to the Mumble voice
// stream.
//
// Mirrors call-capture-worklet.js (which emits 16 kHz PCM16 for the legacy
// mixer) — same ring-buffer resampler, same DSP, different output format.

const TARGET_RATE = 48000;
const FRAME_SAMPLES = 960;

class MumbleCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / TARGET_RATE;
    this.out = new Float32Array(FRAME_SAMPLES);
    this.outLen = 0;

    // Ring buffer holding up to ~2 s of input at the device rate.
    this.cap = Math.ceil(sampleRate * 2);
    this.buf = new Float32Array(this.cap);
    this.head = 0;
    this.count = 0;
    this.outPos = 0;

    // One-pole high-pass ~120 Hz: kills wind rumble, desk thumps, DC offset.
    this.hpX1 = 0;
    this.hpY1 = 0;
    this.HP_COEF = 0.95;
  }

  at(i) {
    return this.buf[(this.head + i) % this.cap];
  }

  emit() {
    const pcm = new Float32Array(FRAME_SAMPLES);
    for (let i = 0; i < FRAME_SAMPLES; i++) {
      const x = this.out[i];
      const y = x - this.hpX1 + this.HP_COEF * this.hpY1;
      this.hpX1 = x;
      this.hpY1 = y;
      // Mild makeup gain for quiet mics, soft-clipped above ~0.7 so loud
      // speech compresses instead of distorting.
      let v = y * 1.35;
      if (v > 0.7) v = 0.7 + (v - 0.7) * 0.25;
      else if (v < -0.7) v = -0.7 + (v + 0.7) * 0.25;
      pcm[i] = Math.max(-1, Math.min(1, v));
    }
    this.port.postMessage(pcm.buffer, [pcm.buffer]);
    this.outLen = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || !channel.length) return true;

    for (let i = 0; i < channel.length; i++) {
      if (this.count === this.cap) {
        this.head = (this.head + 1) % this.cap;
        this.count--;
      }
      this.buf[(this.head + this.count) % this.cap] = channel[i];
      this.count++;
    }

    while (this.outPos + this.step <= this.count) {
      const i0 = Math.floor(this.outPos);
      const frac = this.outPos - i0;
      const a = this.at(i0);
      const b = i0 + 1 < this.count ? this.at(i0 + 1) : a;
      this.out[this.outLen++] = a + (b - a) * frac;
      this.outPos += this.step;
      if (this.outLen === FRAME_SAMPLES) this.emit();
    }

    const consumed = Math.floor(this.outPos);
    if (consumed > 0) {
      this.head = (this.head + consumed) % this.cap;
      this.count -= consumed;
      this.outPos -= consumed;
    }
    return true;
  }
}

registerProcessor('mumble-capture', MumbleCaptureProcessor);
