import { apiFetch, getNativeSessionToken, isNativeVeyraApp } from "@/lib/nativeSession";
import { MumbleCallSession, type MumbleCredentials } from "@/lib/mumbleCall";

// Voice calls: signalling (invite/accept/decline/end, participant list,
// mute badges) travels over /api/calls/ws as JSON, and audio travels through
// a dedicated Mumble server reached via mumble-web-proxy — see mumbleCall.ts
// and docs/calls.md.

// Voice calling UI is shown now that audio runs on the Mumble transport.
export const CALLS_ENABLED = true;

export type CallParticipant = { userId: string; name: string; avatarUrl?: string; muted: boolean };

export type CallSignal = {
  type:
    | "call.invite"
    | "call.accepted"
    | "call.declined"
    | "call.active"
    | "call.ended";
  callId: string;
  conversationId: string;
  title?: string;
  from?: { id: string; username?: string; display_name?: string; avatar_url?: string };
  userId?: string;
  reason?: string;
};

export type CallInfo = {
  callId: string;
  conversationId: string;
  title: string;
  state: "ringing" | "active";
};

type SessionEvents = {
  onPeerJoin?: (userId: string, name: string, avatarUrl?: string) => void;
  onPeerLeave?: (userId: string) => void;
  onPeerMute?: (userId: string, muted: boolean) => void;
  onParticipants?: (participants: CallParticipant[]) => void;
  onEnded?: (reason: string) => void;
  onError?: (message: string) => void;
  onMicDenied?: () => void;
};

// Call rooms are in-memory per server process, so every client MUST use the
// same backend. Resolution order:
//   1. VITE_CALL_SERVER_URL (build-time override)
//   2. GET /api/calls/config → CALL_SERVER_URL env on the API (runtime —
//      works on Vercel/Altare/native without a rebuild)
//   3. "" → same-origin embedded endpoints (single-server self-host only)
const CALL_API_BASE_ENV = String(import.meta.env.VITE_CALL_SERVER_URL || "").replace(/\/+$/, "");
let serverUrlCache: string | null | undefined;

async function callServerBase(): Promise<string> {
  if (CALL_API_BASE_ENV) return CALL_API_BASE_ENV;
  if (serverUrlCache === undefined) {
    try {
      const response = await apiFetch("/api/calls/config");
      const body = await response.json().catch(() => ({}));
      serverUrlCache = body?.url ? String(body.url).replace(/\/+$/, "") : null;
    } catch {
      serverUrlCache = null;
    }
  }
  return serverUrlCache || "";
}

let ticketCache: { token: string; expiresAt: number } | null = null;

async function getCallTicket() {
  if (ticketCache && ticketCache.expiresAt > Date.now() + 5000) return ticketCache.token;
  const response = await apiFetch("/api/calls/ticket", { method: "POST" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.ticket) {
    throw new Error(body.error || "Voice calls are not available on this server.");
  }
  ticketCache = { token: body.ticket, expiresAt: Date.now() + 45_000 };
  return body.ticket as string;
}

async function callApi(path: string, init: RequestInit = {}) {
  const base = await callServerBase();
  if (!base) {
    const response = await apiFetch(`/api/calls${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers || {}) },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Call request failed (${response.status}).`);
    return body;
  }
  const ticket = await getCallTicket();
  const response = await fetch(`${base}/api/calls${path}`, {
    ...init,
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${ticket}`,
      ...(init.headers || {}),
    },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) ticketCache = null; // ticket expired mid-flight — refetch next time
  if (!response.ok) throw new Error(body.error || `Call request failed (${response.status}).`);
  return body;
}

export function startCall(conversationId: string) {
  return callApi("/start", { method: "POST", body: JSON.stringify({ conversation_id: conversationId }) }) as Promise<{
    callId: string; conversationId: string; state: string; title?: string; existing?: boolean;
  }>;
}

export function acceptCall(callId: string) {
  return callApi(`/${callId}/accept`, { method: "POST" }) as Promise<{ ok: boolean; callId: string; conversationId: string; title?: string }>;
}

export function declineCall(callId: string) {
  return callApi(`/${callId}/decline`, { method: "POST" }).catch(() => ({}));
}

export function endCall(callId: string) {
  return callApi(`/${callId}/end`, { method: "POST" }).catch(() => ({}));
}

export function callState(conversationId: string) {
  return callApi(`/state?conversation_id=${encodeURIComponent(conversationId)}`) as Promise<{
    call?: { callId: string; conversationId: string; state: string; title?: string; participants?: CallParticipant[] } | null;
  }>;
}

async function wsUrl() {
  const base = await callServerBase();
  if (base) {
    // Remote call server: wss(s)://<call-host>/api/calls/ws?ticket=<ticket>
    const ticket = await getCallTicket();
    const url = new URL(base);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.pathname = "/api/calls/ws";
    url.search = `ticket=${encodeURIComponent(ticket)}`;
    return url.toString();
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const sameOrigin = `${proto}//${window.location.host}/api/calls/ws`;
  // Native apps authenticate API calls with a Bearer token, not cookies —
  // pass it as a query param for the WS handshake.
  if (isNativeVeyraApp()) {
    return getNativeSessionToken().then((token) => (token ? `${sameOrigin}?token=${encodeURIComponent(token)}` : sameOrigin));
  }
  return Promise.resolve(sameOrigin);
}

export class CallSession {
  private ws: WebSocket | null = null;
  private mumble: MumbleCallSession | null = null;
  private muted = false;      // effective mute sent to others
  private userMuted = false;  // the user's own mute toggle
  private deafened = false;   // deafen = self-mute + local playback mute
  private closed = false;
  private micDenied = false;
  readonly callId: string;
  readonly conversationId: string;
  participants: CallParticipant[] = [];

  constructor(callId: string, conversationId: string, private events: SessionEvents = {}) {
    this.callId = callId;
    this.conversationId = conversationId;
  }

  get isMuted() { return this.muted; }
  get isUserMuted() { return this.userMuted; }
  get isDeafened() { return this.deafened; }
  get isOpen() { return !this.closed && this.ws?.readyState === WebSocket.OPEN; }
  get hasMic() { return !this.micDenied; }

  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private attachSocket(ws: WebSocket) {
    ws.onmessage = (event) => {
      if (typeof event.data === "string") {
        this.handleSignal(JSON.parse(event.data));
      }
      // Binary audio frames are legacy — the Mumble transport carries audio
      // now, so anything binary arriving here is ignored.
    };
    ws.onclose = () => {
      if (this.closed) return;
      // Auto-reconnect: the server keeps the call room alive, so a dropped
      // socket (wifi blip, proxy timeout) shouldn't end the call for us.
      if (this.reconnectAttempts < 3) {
        this.reconnectAttempts += 1;
        this.reconnectTimer = setTimeout(() => { void this.reconnect(); }, 1200 * this.reconnectAttempts);
        return;
      }
      this.events.onEnded?.("disconnected");
      this.cleanup();
    };
    ws.onerror = () => this.events.onError?.("Connection to the call server failed.");
  }

  private waitOpen(ws: WebSocket): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out connecting to the call.")), 10000);
      const onOpen = () => { clearTimeout(timer); cleanup(); resolve(); };
      const onFail = () => { clearTimeout(timer); cleanup(); reject(new Error("Could not connect to the call server.")); };
      const cleanup = () => {
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onFail);
        ws.removeEventListener("close", onFail);
      };
      ws.addEventListener("open", onOpen, { once: true });
      ws.addEventListener("error", onFail, { once: true });
      ws.addEventListener("close", onFail, { once: true });
    });
  }

  private sendJoin() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "join", callId: this.callId }));
    }
  }

  private async reconnect() {
    if (this.closed) return;
    try {
      const url = await wsUrl();
      const ws = new WebSocket(url);
      this.attachSocket(ws);
      this.ws = ws;
      await this.waitOpen(ws);
      this.sendJoin();
      // Re-apply mute/deafen — the server registers a fresh socket as unmuted.
      this.applyEffectiveMute();
    } catch {
      // Failed attempt — onclose/onerror will schedule the next retry.
      if (this.ws) this.ws.close();
    }
  }

  private async mumbleCredentials(): Promise<MumbleCredentials> {
    const body = await callApi("/mumble", {
      method: "POST",
      body: JSON.stringify({ callId: this.callId }),
    });
    if (!body?.url || !body?.channel || !body?.username) {
      throw new Error(body?.error || "Voice server is not configured.");
    }
    return {
      url: String(body.url),
      username: String(body.username),
      password: String(body.password || ""),
      channel: String(body.channel),
    };
  }

  async start(): Promise<void> {
    // Audio transport first: if the Mumble connect fails we never join the
    // signalling room, so nobody sees us as a participant who can't speak.
    this.mumble = await MumbleCallSession.connect(() => this.mumbleCredentials(), {
      onError: (message) => this.events.onError?.(message),
    });
    // Mic is optional: users without one (or who deny permission) still join
    // and hear the call — Mumble simply receives no voice from them.
    await this.mumble.startMic().catch(() => {
      this.micDenied = true;
      this.events.onMicDenied?.();
    });

    const url = await wsUrl();
    this.ws = new WebSocket(url);
    this.attachSocket(this.ws);
    await this.waitOpen(this.ws);
    this.sendJoin();
  }

  private handleSignal(msg: Record<string, unknown>) {
    switch (msg.type) {
      case "welcome":
        this.reconnectAttempts = 0;
        this.participants = (msg.participants as CallParticipant[]) || [];
        this.events.onParticipants?.(this.participants);
        break;
      case "peer-joined":
        this.events.onPeerJoin?.(String(msg.userId), String(msg.name || ""), String(msg.avatarUrl || ""));
        break;
      case "peer-left":
        this.events.onPeerLeave?.(String(msg.userId));
        break;
      case "muted":
        this.events.onPeerMute?.(String(msg.userId), Boolean(msg.muted));
        break;
      case "error": {
        const message = String(msg.message || "Call error.");
        this.events.onError?.(message);
        // A rejected join means the room is gone — don't sit in a dead call.
        if (/no longer active|not allowed/i.test(message)) {
          this.events.onEnded?.("ended");
          this.cleanup();
          this.ws?.close();
        }
        break;
      }
    }
  }

  setMuted(muted: boolean) {
    this.userMuted = muted;
    this.applyEffectiveMute();
  }

  setDeafened(deafened: boolean) {
    this.deafened = deafened;
    this.mumble?.setDeafened(deafened);
    this.applyEffectiveMute();
  }

  private applyEffectiveMute() {
    const effective = this.userMuted || this.deafened;
    this.muted = effective;
    this.mumble?.setMuted(effective);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "mute", muted: effective }));
    }
  }

  leave() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try { this.ws.send(JSON.stringify({ type: "leave" })); } catch { /* ignore */ }
    }
    this.closed = true;
    this.cleanup();
    this.ws?.close();
    this.ws = null;
  }

  private cleanup() {
    this.closed = true;
    this.mumble?.leave();
    this.mumble = null;
  }
}
