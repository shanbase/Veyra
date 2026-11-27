import mumbleConnect from "mumble-client-websocket";
import type { MumbleChannel, MumbleClient, MumbleUser } from "mumble-client";
import type { Writable } from "node:stream";
import { mumbleCodecs, opusSupported, setOpusAdvertised } from "@/lib/mumbleCodecs";

// Mumble voice transport for calls. Audio flows through a Mumble server
// (Murmur) reached via mumble-web-proxy's WebSocket endpoint — browsers can't
// speak the raw Mumble TCP/UDP protocol, so the proxy terminates WS and
// bridges to Murmur. mumble-client handles the protocol; mumbleCodecs
// (WebCodecs Opus) handles encode/decode.
//
// Veyra signalling (invites, participant list, mute badges) still travels
// over /api/calls/ws via CallSession — this class only carries audio plus
// the self mute/deafen state Murmur needs.

export type MumbleCredentials = {
  url: string;
  username: string;
  password?: string;
  channel: string;
};

type MumbleEvents = {
  onError?: (message: string) => void;
};

const CHANNEL_WAIT_MS = 5_000;
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 8000];

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MumbleCallSession {
  private client: MumbleClient | null = null;
  private voice: Writable | null = null;
  private audioCtx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private stream: MediaStream | null = null;
  private worklet: AudioWorkletNode | null = null;
  private playheads = new Map<number, number>();
  private detachUser = new Map<number, () => void>();
  private muted = false;
  private deafened = false;
  private closed = false;
  private everConnected = false;
  private connecting = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private credsProvider: () => Promise<MumbleCredentials>;
  private events: MumbleEvents;

  private constructor(credsProvider: () => Promise<MumbleCredentials>, events: MumbleEvents) {
    this.credsProvider = credsProvider;
    this.events = events;
  }

  static async connect(credsProvider: () => Promise<MumbleCredentials>, events: MumbleEvents = {}): Promise<MumbleCallSession> {
    // Opus is the only codec browsers can realistically do — check support
    // BEFORE advertising it in Authenticate, and fail loudly if absent.
    const supported = await opusSupported();
    setOpusAdvertised(supported);
    if (!supported) {
      throw new Error("This browser doesn't support Opus audio, which voice calls require.");
    }
    const session = new MumbleCallSession(credsProvider, events);
    // `initial` failures reject so CallSession can abort the join; drops
    // after a successful connect schedule background reconnects instead.
    await session.connectClient(true);
    return session;
  }

  get isConnected() {
    return Boolean(this.client);
  }

  // ---- connection lifecycle ----

  private async connectClient(initial = false) {
    if (this.closed || this.connecting) return;
    this.connecting = true;
    try {
      // Fresh credentials on every attempt: reconnects get a new random
      // username (avoids Murmur duplicate-name kicks) and a fresh proxy
      // token, since the old ones may have expired mid-call.
      const creds = await this.credsProvider();
      const client = await mumbleConnect(creds.url, {
        username: creds.username,
        password: creds.password,
        codecs: mumbleCodecs,
        clientSoftware: "Veyra",
      });
      if (this.closed) { client.disconnect(); return; }
      this.client = client;
      this.reconnectAttempt = 0;
      client.on("disconnected", () => this.handleDisconnected());
      client.on("error", () => this.events.onError?.("Voice connection error."));
      client.on("newUser", (user: MumbleUser) => this.attachUser(user));
      for (const user of client.users) {
        if (user !== client.self) this.attachUser(user);
      }
      const channel = await this.ensureChannel(client, creds.channel);
      if (this.closed) { client.disconnect(); return; }
      client.self.setChannel(channel);
      // Only count as connected once we're actually in the channel — an
      // initial connect that fails here must still reject connect().
      this.everConnected = true;
      // Re-apply mute state — a reconnect starts unmuted server-side.
      client.setSelfMute(this.muted || this.deafened);
      client.setSelfDeaf(this.deafened);
      // If the mic is already running (mid-call reconnect), re-open the
      // voice stream on the new client.
      if (this.stream) this.openVoiceStream();
    } catch (error) {
      if (this.closed) return;
      if (initial && !this.everConnected) throw error;
      // Only surface the first reconnect failure — the "reconnecting" toast
      // already went out on disconnect; repeating it every retry is noise.
      if (this.reconnectAttempt <= 1) {
        this.events.onError?.(error instanceof Error ? error.message : "Could not connect to the voice server.");
      }
      this.scheduleReconnect();
    } finally {
      this.connecting = false;
    }
  }

  private handleDisconnected() {
    this.client = null;
    this.voice = null;
    // The old client object is dead — drop its per-user listeners and
    // playheads so the reconnect attaches fresh handlers to the new users.
    for (const cleanup of this.detachUser.values()) cleanup();
    this.detachUser.clear();
    this.playheads.clear();
    if (this.closed) return;
    this.events.onError?.("Voice connection lost — reconnecting…");
    this.scheduleReconnect();
  }

  private scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    // Retry forever at a capped backoff — a Mumble server restart shouldn't
    // permanently kill a call that's still alive on the signalling socket.
    const index = Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1);
    const delay = RECONNECT_DELAYS_MS[index];
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectClient();
    }, delay);
  }

  private async ensureChannel(client: MumbleClient, name: string): Promise<MumbleChannel> {
    // The channel may be created by whichever participant connects first —
    // give a simultaneous joiner a grace window before we create it ourselves.
    const deadline = Date.now() + CHANNEL_WAIT_MS;
    while (Date.now() < deadline) {
      const existing = client.getChannel(name);
      if (existing) return existing;
      await sleep(100);
    }
    client._send({
      name: "ChannelState",
      payload: { channel_id: 0, name, parent: 0, temporary: true },
    });
    const createDeadline = Date.now() + CHANNEL_WAIT_MS;
    while (Date.now() < createDeadline) {
      const created = client.getChannel(name);
      if (created) return created;
      await sleep(100);
    }
    throw new Error("Could not join the voice channel.");
  }

  // ---- remote audio ----

  private attachUser(user: MumbleUser) {
    if (this.detachUser.has(user._id)) return;
    const onVoice = (stream: NodeJS.ReadableStream) => {
      stream.on("data", (data) => this.playVoice(user._id, data));
    };
    const onRemove = () => {
      this.playheads.delete(user._id);
      this.detachUser.get(user._id)?.();
      this.detachUser.delete(user._id);
    };
    user.on("voice", onVoice);
    user.on("remove", onRemove);
    this.detachUser.set(user._id, () => {
      user.off("voice", onVoice);
      user.off("remove", onRemove);
    });
  }

  private playVoice(userId: number, data: { pcm: Float32Array; numberOfChannels: number }) {
    if (this.closed || this.deafened || !this.audioCtx) return;
    const ctx = this.audioCtx;
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});

    const channels = Math.max(1, data.numberOfChannels | 0);
    const frames = Math.floor(data.pcm.length / channels);
    if (!frames) return;
    const out = ctx.createBuffer(1, frames, 48000);
    const channelData = out.getChannelData(0);
    if (channels === 1) {
      channelData.set(data.pcm.subarray(0, frames));
    } else {
      // Downmix interleaved channels by averaging.
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += data.pcm[i * channels + c];
        channelData[i] = sum / channels;
      }
    }

    // Per-speaker jitter buffer, same policy as the old mixer client:
    // ~220 ms cushion, resync if we fall behind or run too far ahead.
    const now = ctx.currentTime;
    let next = this.playheads.get(userId) ?? 0;
    if (next < now + 0.05 || next > now + 0.6) next = now + 0.22;
    const source = ctx.createBufferSource();
    source.buffer = out;
    source.connect(this.masterGain ?? ctx.destination);
    source.start(next);
    this.playheads.set(userId, next + out.duration);
  }

  // ---- microphone ----

  async startMic(): Promise<void> {
    const client = this.client;
    if (!client || this.closed) throw new Error("Not connected to the voice server.");
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone API unavailable.");

    // One AudioContext serves both playback and capture.
    this.audioCtx ??= new AudioContext({ latencyHint: "interactive" });
    void this.audioCtx.resume().catch(() => {});
    this.masterGain ??= this.audioCtx.createGain();
    this.masterGain.gain.value = this.deafened ? 0 : 1;
    this.masterGain.connect(this.audioCtx.destination);

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        googEchoCancellation: true,
        googNoiseSuppression: true,
        googAutoGainControl: true,
        googHighpassFilter: true,
        googTypingNoiseDetection: true,
      } as MediaTrackConstraints,
      video: false,
    });

    let workletReady = false;
    if (this.audioCtx.audioWorklet) {
      try {
        await this.audioCtx.audioWorklet.addModule("/mumble-capture-worklet.js");
        workletReady = true;
      } catch {
        workletReady = false;
      }
    }
    if (!workletReady) throw new Error("Audio capture is not supported in this browser.");

    const source = this.audioCtx.createMediaStreamSource(this.stream);
    this.worklet = new AudioWorkletNode(this.audioCtx, "mumble-capture");
    this.worklet.port.onmessage = (event) => {
      if (this.muted || !this.voice || this.closed) return;
      const pcm = new Float32Array(event.data as ArrayBuffer);
      if (pcm.length) this.voice.write(pcm);
    };
    source.connect(this.worklet);
    // Never connect the worklet to destination — that would feed the mic
    // back into the speakers.

    this.openVoiceStream();
  }

  private openVoiceStream() {
    if (!this.client || this.voice) return;
    // target 0 = normal channel speech, 1 channel.
    this.voice = this.client.createVoiceStream(0, 1);
  }

  // ---- controls ----

  setMuted(muted: boolean) {
    this.muted = muted;
    this.client?.setSelfMute(muted || this.deafened);
  }

  setDeafened(deafened: boolean) {
    this.deafened = deafened;
    if (this.masterGain && this.audioCtx) {
      this.masterGain.gain.setTargetAtTime(deafened ? 0 : 1, this.audioCtx.currentTime, 0.02);
    }
    this.client?.setSelfMute(this.muted || deafened);
    this.client?.setSelfDeaf(deafened);
  }

  leave() {
    this.closed = true;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    try { this.voice?.end(); } catch { /* ignore */ }
    this.voice = null;
    try { this.client?.disconnect(); } catch { /* ignore */ }
    this.client = null;
    for (const cleanup of this.detachUser.values()) cleanup();
    this.detachUser.clear();
    this.playheads.clear();
    for (const track of this.stream?.getTracks() || []) track.stop();
    this.stream = null;
    try { void this.worklet?.disconnect(); } catch { /* ignore */ }
    this.worklet = null;
    try { void this.audioCtx?.close().catch(() => {}); } catch { /* ignore */ }
    this.audioCtx = null;
    this.masterGain = null;
  }
}
