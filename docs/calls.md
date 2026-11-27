# Voice Calls

Veyra supports self-hosted audio calls in 1:1 and group conversations. Signalling and call state run on Veyra's own Node server; **audio runs on a dedicated Mumble server (Murmur)** reached through mumble-web-proxy.

## How it works

- **Signalling** — invite / accept / decline / end events are broadcast over Supabase Realtime as `call-signal` messages on each member's user topic (`server/realtime.mjs` → `publishCallSignal`). This is why ringing works even when the conversation isn't open.
- **Call state / presence** — `POST /api/calls/mumble` (`server/calls.mjs`) mints per-call Mumble credentials after verifying conversation membership: a unique username (`veyra-<userId>-<rand>`), the configured server password, and a deterministic temporary channel name (`call-<callId>`). First joiner creates the channel; everyone else joins it.
- **Audio** — browsers can't speak the Mumble protocol (raw TCP control + UDP voice), so clients connect to **mumble-web-proxy**, which terminates a WebSocket and bridges to Murmur. `src/lib/mumbleCall.ts` wraps `mumble-client` + `mumble-client-websocket`; `src/lib/mumbleCodecs.ts` implements mumble-client's codec interface on **WebCodecs Opus** (48 kHz mono, 20 ms frames). `public/mumble-capture-worklet.js` captures the mic at 48 kHz Float32; per-speaker jitter buffering handles playout. Voice falls back to UDPTunnel over the same socket when no separate voice channel exists.
- **Signalling socket** — `/api/calls/ws` (`server/calls.mjs`) now carries JSON only: join/mute/leave plus peer join/leave and the participant list that drives the call UI. The old PCM/Opus mixer was removed.
- **Client** — `src/lib/calls.ts` (`CallSession`) orchestrates both transports: Mumble first (if it fails, the user never joins the signalling room), then the signalling socket. `src/components/calls/CallProvider.tsx` owns call state, the incoming-call dialog, and the in-call panel.
- **Closed-app ringing** — `POST /api/calls/start` also fires a high-priority FCM push (`sendCallInvitePush` in `server/notifications.mjs`) to every member's `native_push_tokens` devices with `{type:'call.invite', call_id, conversation_id, title, from_name, avatar_url}`. Requires `FCM_SERVICE_ACCOUNT_JSON` on whichever server handles `/start` (the call server) plus registered device tokens. The push targets the `veyra_calls` Android channel (IMPORTANCE_HIGH, default sound + vibration, created client-side via `PushNotifications.createChannel`). Tapping the notification dispatches `veyra:call-invite` in the WebView; `CallProvider` re-checks `/api/calls/state` before ringing so stale pushes don't ghost-ring. Call invites ignore ntfy/DM notification preferences — a ringing call always notifies.
- **Full-screen incoming call (Android)** — the manifest script (`scripts/configure-android-permissions.mjs`) adds `USE_FULL_SCREEN_INTENT`, `android:showWhenLocked`, and `android:turnScreenOn` so a call invite can cover the screen/lock screen like Messenger. The in-app `IncomingCallDialog` is a full-screen opaque caller screen (avatar, name, decline/accept) shown for both realtime invites and push-tap cold starts.

## Mumble infrastructure

Calls need two pieces of voice infrastructure alongside the API:

1. **Murmur** (`mumble-server`) — the actual Mumble server. Altare server `Veyra-calls` (Stockholm) runs `ghcr.io/parkervcp/yolks:voice_mumble` on port 26720. `murmur.ini` defaults are fine; if `serverpassword` is set there, mirror it in `MUMBLE_PASSWORD`.
2. **mumble-web-proxy** — a small WebSocket↔Mumble bridge ([mumble-voip/mumble-web-proxy](https://github.com/mumble-voip/mumble-web-proxy)) deployed as the Altare Docker app `Veyra-calls-MP` (`halcyonazure/mumble-proxy`, listens on 64737, `MUMBLE_SERVER` → Murmur). It only accepts insecure `ws://` and has no public domain on Altare, so the API reaches it over the team **private network** (`100.80.x.x` addresses — DNS names don't resolve inside Docker apps, use the IP).

Two env modes, set on **every** process that serves `/api/calls/*` (the main API and the dedicated call server — both share `registerCallRoutes`):

- `MUMBLE_UPSTREAM=ws://<proxy-private-ip>:64737` — **recommended**. `/api/calls/mumble` returns a same-origin `wss://<host>/api/calls/mumble-ws?pt=<token>` URL; the server pipes the WS upgrade to the proxy (`handleMumbleUpgrade` in `server/calls.mjs`). Auth is a 6 h HMAC `pt` token minted per join (`CALL_TICKET_SECRET` required — falls back to session-cookie/native-token auth when unset). No public endpoint needed for the proxy.
- `MUMBLE_URL=wss://<public-proxy>` — direct mode for when the proxy has its own public `wss://` endpoint (e.g. local dev `ws://localhost:64737`). `MUMBLE_URL` wins if both are set.

When neither is set, `/api/calls/mumble` returns 503 and calls can't connect audio. `MUMBLE_PASSWORD` is the `serverpassword` Murmur requires for unregistered users (empty when unset).

In proxy mode the mumble-web-proxy is only reachable through the authenticated upgrade — much safer than a public endpoint. In direct mode the proxy URL is not secret: anyone who learns it can join Mumble channels directly, so keep channel names unguessable and tighten Murmur ACLs if that matters.

## Deployment requirements

Calls need a **long-running Node server** — the same process that serves the API on Altare (`server/index.mjs` / `server/start.mjs`) or the dedicated call server below. Signalling WebSockets share the app's HTTPS port, which Altare supports.

### Dedicated call server (recommended for Vercel frontends)

`server/call-server.mjs` runs ONLY the call API + signalling socket, packaged as `ghcr.io/<owner>/veyra-call-server` by `.github/workflows/call-server-image.yml` and deployed as the Altare Docker app **veyra-calls** (Secondary team, `https://veyra-calls.go.altare.global`, 200% CPU / 3 GB / 5 GB, auto-updates on new `:latest` images).

Cross-origin auth uses **60-second HMAC tickets**: the main API exposes `POST /api/calls/ticket` (normal session auth) and the call server verifies `CALL_TICKET_SECRET` — no cookies cross sites.

**Call rooms are in-memory per process, so every client must use the SAME call backend.** `GET /api/calls/config` returns `CALL_SERVER_URL` from the API's env; clients prefer `VITE_CALL_SERVER_URL` (build-time) then fall back to that runtime value, then to same-origin embedded calls. Set on the API serving the frontend:

- `CALL_SERVER_URL=https://veyra-calls.go.altare.global` (runtime)
- `CALL_TICKET_SECRET=<same value on both the API and call server>` (runtime)
- `VITE_CALL_SERVER_URL` — optional build-time override; the runtime config makes it unnecessary

The call server env needs: `CALL_TICKET_SECRET`, `MUMBLE_UPSTREAM` (or `MUMBLE_URL`), `MUMBLE_PASSWORD` (if used), `USE_MARIADB=false` + `POSTGRES_*`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (signalling), `NODE_ENV=production`.

**Vercel cannot host calls itself**: serverless functions have no persistent process and cannot accept WebSocket upgrades. Without `VITE_CALL_SERVER_URL`, the Vercel deployment's call button fails with a toast and everything else keeps working. With it, Vercel frontends use the Altare call server.

The Altare-hosted app (`veyra.go.altare.global`) works either way: embedded calls via session cookie by default, or the dedicated server when `VITE_CALL_SERVER_URL` is set at build time (then `CALL_TICKET_SECRET` must also be in its runtime env).

## Limits (v1)

- Audio only — no video, screen share. Call history appears as Messenger-style entries in the conversation: `endCall` writes an encrypted `messages` row whose content is a `{"v":1,"kind":"voice_call",...}` marker (outcome, duration, participant count); `CallLogCard` renders it with status, duration, and a "Call again" button. Requires `MESSAGE_ENCRYPTION_KEY` on the call server or the row is stored unencrypted.
- Max 12 participants per call (`MAX_PARTICIPANTS` in `server/calls.mjs`); Mumble channel capacity is governed by Murmur's own limits.
- **Codec**: Opus via WebCodecs at 48 kHz — browsers without `AudioEncoder`/`AudioDecoder` Opus support can't join audio (the client shows an error). Opus is ~50 bytes per 20 ms frame.
- **Unanswered calls auto-cancel after 15 s** — the caller's log card shows a missed-call outcome.
- Call state is in-memory: a server restart drops active calls (clients see "disconnected"). Ringing calls time out after 90 s; empty calls are cleaned up after 30 s. Clients auto-reconnect the signalling socket up to 3 times and the Mumble connection retries with capped backoff; mute/deafen state is re-applied on both.
- Mumble channels are `temporary` — Murmur removes them when empty, so dead call channels don't accumulate.
