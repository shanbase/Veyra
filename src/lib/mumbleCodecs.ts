import { Buffer } from "buffer";
import { Transform } from "stream";

// mumble-client "Codecs" implementation backed by WebCodecs Opus.
//
// mumble-client expects Node streams, but vite-plugin-node-polyfills provides
// a working `stream` Transform in the browser bundle. AudioEncoder/Decoder
// are async, so input chunks are queued until the codec is configured; output
// packets are correlated back to their source via FIFO queues (one packet
// per 20 ms frame, in order).
//
// Mumble speaks 48 kHz mono PCM (Float32Array, interleaved) and Opus packets.
// We always send/receive 20 ms frames (960 samples / ~50-byte packets).

const WEB_CODECS_OPUS = "opus";
// mumble-client/mumble-streams name the codec "Opus" (capital O) on the
// voice wire and in Codecs callbacks; WebCodecs config wants lowercase.
const MUMBLE_OPUS = "Opus";
const SAMPLE_RATE = 48000;
const FRAME_SAMPLES = 960; // 20 ms @ 48 kHz
const FRAME_MS = 20;

export interface MumblePcmChunk {
  target: unknown;
  pcm: Float32Array;
  numberOfChannels: number;
  position?: { x: number; y: number; z: number } | null;
  bitrate?: number;
}

interface PendingMeta {
  target: unknown;
  position?: { x: number; y: number; z: number } | null;
}

let supportPromise: Promise<boolean> | null = null;
export function opusSupported(): Promise<boolean> {
  if (typeof AudioEncoder === "undefined" || typeof AudioDecoder === "undefined") {
    return Promise.resolve(false);
  }
  if (!supportPromise) {
    supportPromise = Promise.all([
      AudioEncoder.isConfigSupported({ codec: WEB_CODECS_OPUS, sampleRate: SAMPLE_RATE, numberOfChannels: 1, bitrate: 24000 } as AudioEncoderConfig),
      AudioDecoder.isConfigSupported({ codec: WEB_CODECS_OPUS, sampleRate: SAMPLE_RATE, numberOfChannels: 1 } as AudioDecoderConfig),
    ])
      .then(([enc, dec]) => Boolean(enc.supported && dec.supported))
      .catch(() => false);
  }
  return supportPromise;
}

// ---- encoder ----

class OpusEncoderStream extends Transform {
  private encoder: AudioEncoder | null = null;
  private ready: Promise<void>;
  private pending: PendingMeta[] = [];
  private timestamp = 0;

  constructor() {
    super({ objectMode: true, decodeStrings: false });
    this.ready = (async () => {
      try {
        const encoder = new AudioEncoder({
          output: (chunk) => this.onEncoded(chunk),
          error: () => { this.encoder = null; },
        });
        await encoder.configure({
          codec: WEB_CODECS_OPUS,
          sampleRate: SAMPLE_RATE,
          numberOfChannels: 1,
          bitrate: 24000,
        } as AudioEncoderConfig);
        this.encoder = encoder;
      } catch {
        this.encoder = null;
      }
    })();
  }

  private onEncoded(chunk: EncodedAudioChunk) {
    const meta = this.pending.shift();
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    chunk.close();
    this.push({
      target: meta?.target ?? 0,
      codec: MUMBLE_OPUS,
      frame: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
      position: meta?.position ?? null,
    });
  }

  _transform(
    chunk: MumblePcmChunk,
    _encoding: string,
    callback: (error?: Error | null, data?: unknown) => void,
  ) {
    void (async () => {
      await this.ready;
      const encoder = this.encoder;
      if (!encoder || this.destroyed) { callback(); return; }
      // Backpressure: drop rather than queue seconds of stale audio.
      if (encoder.encodeQueueSize > 12) { this.pending.shift(); callback(); return; }
      const channels = Math.max(1, chunk.numberOfChannels | 0);
      const frames = Math.floor(chunk.pcm.length / channels);
      if (!frames) { callback(); return; }
      this.pending.push({ target: chunk.target, position: chunk.position ?? null });
      try {
        const audioData = new AudioData({
          format: "f32",
          sampleRate: SAMPLE_RATE,
          numberOfFrames: frames,
          numberOfChannels: channels,
          timestamp: this.timestamp,
          data: chunk.pcm.buffer.slice(
            chunk.pcm.byteOffset,
            chunk.pcm.byteOffset + frames * channels * 4,
          ) as ArrayBuffer,
        });
        this.timestamp += Math.round((frames / SAMPLE_RATE) * 1e6);
        encoder.encode(audioData);
        audioData.close();
      } catch {
        this.pending.pop();
      }
      callback();
    })().catch(() => callback());
  }

  _final(callback: (error?: Error | null) => void) {
    const encoder = this.encoder;
    if (!encoder) { callback(); return; }
    encoder.flush().then(() => callback()).catch(() => callback());
  }

  _destroy(error: Error | null, callback: (error?: Error | null) => void) {
    try { void this.encoder?.close(); } catch { /* ignore */ }
    this.encoder = null;
    callback(error);
  }
}

// ---- decoder ----

interface VoiceChunk {
  target: unknown;
  codec: string;
  frame: Buffer | null;
  position?: { x: number; y: number; z: number } | null;
}

class OpusDecoderStream extends Transform {
  private decoder: AudioDecoder | null = null;
  private ready: Promise<void>;
  private pending: PendingMeta[] = [];
  private timestamp = 0;

  constructor() {
    super({ objectMode: true, decodeStrings: false });
    this.ready = (async () => {
      try {
        const decoder = new AudioDecoder({
          output: (data) => this.onDecoded(data),
          error: () => { this.decoder = null; },
        });
        await decoder.configure({ codec: WEB_CODECS_OPUS, sampleRate: SAMPLE_RATE, numberOfChannels: 1 } as AudioDecoderConfig);
        this.decoder = decoder;
      } catch {
        this.decoder = null;
      }
    })();
  }

  private pushPcm(target: unknown, pcm: Float32Array, channels: number, position: PendingMeta["position"]) {
    this.push({ target, pcm, numberOfChannels: channels, position: position ?? null });
  }

  private onDecoded(audioData: AudioData) {
    const meta = this.pending.shift();
    const frames = audioData.numberOfFrames;
    const channels = Math.max(1, audioData.numberOfChannels | 0);
    const samples = new Float32Array(frames * channels);
    try {
      audioData.copyTo(samples, { format: "f32", planeIndex: 0 } as AudioDataCopyToOptions);
    } catch {
      // Copy failed — emit silence of the right length instead.
    }
    audioData.close();
    this.pushPcm(meta?.target ?? "normal", samples, channels, meta?.position);
  }

  _transform(chunk: VoiceChunk, _encoding: string, callback: (error?: Error | null, data?: unknown) => void) {
    void (async () => {
      await this.ready;
      const decoder = this.decoder;
      // Lost-frame marker (frame === null): emit silence so playout stays
      // gapless; mumble-client already computed the right duration.
      if (!chunk.frame) {
        this.pushPcm(chunk.target ?? "normal", new Float32Array(FRAME_SAMPLES), 1, chunk.position);
        callback();
        return;
      }
      if (!decoder || this.destroyed || chunk.codec !== MUMBLE_OPUS) { callback(); return; }
      this.pending.push({ target: chunk.target, position: chunk.position ?? null });
      try {
        const bytes = chunk.frame instanceof Uint8Array
          ? chunk.frame
          : new Uint8Array(chunk.frame.buffer, chunk.frame.byteOffset, chunk.frame.byteLength);
        const encoded = new EncodedAudioChunk({
          type: "key",
          timestamp: this.timestamp,
          data: bytes,
        });
        this.timestamp += FRAME_MS * 1000;
        decoder.decode(encoded);
      } catch {
        this.pending.pop();
        this.pushPcm(chunk.target ?? "normal", new Float32Array(FRAME_SAMPLES), 1, chunk.position);
      }
      callback();
    })().catch(() => callback());
  }

  _destroy(error: Error | null, callback: (error?: Error | null) => void) {
    try { void this.decoder?.close(); } catch { /* ignore */ }
    this.decoder = null;
    callback(error);
  }
}

// ---- Codecs interface ----

// `opus` is what we advertise in the Mumble Authenticate message. It's only
// set true after opusSupported() resolves — mumbleCall awaits that check
// before connecting so the advertisement is always honest.
let opusAdvertised = false;
export function setOpusAdvertised(value: boolean) {
  opusAdvertised = value;
}

export const mumbleCodecs = {
  celt: [] as number[],
  get opus() { return opusAdvertised; },
  getDuration(_codec: string, _frame: Buffer): number {
    // Every packet we encode/decode is exactly one 20 ms Opus frame.
    return FRAME_MS;
  },
  createEncoderStream(_codec: string) {
    return new OpusEncoderStream();
  },
  createDecoderStream(_user: unknown) {
    return new OpusDecoderStream();
  },
};
