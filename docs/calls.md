# Calls

Veyra voice/video calls are LiveKit SFU sessions wrapped in an authoritative
server-side lifecycle, with a native Android incoming-call layer for
closed-app ringing and a Messenger-style in-call UI. This document describes
the system as implemented (1.3.9).

## Architecture

- **Media:** LiveKit (`livekit-client` in `src/components/chat/calls/useCallRoom.ts`).
  The API mints short-lived room JWTs at `POST /api/calls/token`
  (`server/core/app.mjs`); `LIVEKIT_URL`/`LIVEKIT_WSS_URL`/`LIVEKIT_API_KEY`/
  `LIVEKIT_API_SECRET`/`TURN_*` stay server-only. `LIVEKIT_WSS_URL` wins over
  `LIVEKIT_URL` (an https page connecting to `ws://` signaling is blocked as
  mixed content). The SFU and coturn run self-hosted on an Altare sandbox
  (binaries under supervisor; media never touches Vercel or the database).
  A signed LiveKit webhook at `POST /api/calls/webhook` keeps
  `call_participants`/`call_sessions` and voice-channel occupancy in sync
  with real media presence.
- **State authority:** `call_sessions` (one live call per conversation:
  `ringing` → `active` → `ended`/`declined`/`missed`/`cancelled`) and
  `call_participants` in `server/services/calls.mjs`. Every transition is
  idempotent. Group calls finalize when the last participant leaves; 1:1
  (`dm:` room, exactly two members) calls finalize for everyone on either
  party's hangup (`end`/`leave` action, or a `participant_left` webhook
  after answer) — a transient media drop that rejoins after finalize needs
  a fresh call, same as a hangup. Declining a **group** ring is per-member
  (`declineRingingCall`): the decliner is recorded as a left participant and
  only their devices are told to stop (FCM `veyra_call_update` scoped to
  them; the still-ringing realtime change carries `declined_user_id` so
  their other web devices converge) — the session finalizes as `declined`
  only once every non-caller member has declined, and lazy expiry covers
  members who never respond.
- **History:** `call_history` rows (id = call id, written once) power the
  in-chat call log (`CallHistoryRow` in `ChatView.tsx`) and missed-call
  badges in the conversation list (`GET /api/calls/history`, `/recents`).
- **Realtime:** every transition publishes a `call_sessions` db-change to all
  conversation members, so web/desktop/Android converge without polling.
  `/api/calls/start` awaits the broadcast and FCM sends before responding —
  on serverless, fire-and-forget after `res.json()` freezes and silently
  drops rings.

## API endpoints

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/calls/start` | session | Create ringing session + FCM ring to members |
| `POST /api/calls/action` | session | accept / decline / cancel / end / expire / join / leave |
| `POST /api/calls/native-action` | HMAC token | Same actions for the native Android layer (no session) |
| `GET /api/calls/state?conversation_id=` | session | Current live call for resume/rejoin |
| `GET /api/calls/history?conversation_id=` | session | Paginated call log |
| `GET /api/calls/recents` | session | Latest outcome per conversation (missed-call badges) |
| `POST /api/calls/native-token` | session | Mint an action token for ongoing-call "Open" flows |
| `POST /api/calls/token` | session | LiveKit room JWT (accepts `call_id`, `initiator`, `video`). Voice channels enforce their `user_limit` here: 409 "This voice channel is full." when occupancy (excluding the caller) reaches the limit; the sidebar shows a Full state. |
| `POST /api/calls/webhook` | LiveKit JWT | Media presence → session/occupancy sync |

Rooms: `dm:<conversationId>` (1:1), `gc:<conversationId>` (group),
`vc:<channelId>` (server voice channel — gated by server membership +
`VIEW_CHANNEL` via `computeChannelPermissions`). The token JWT carries the
user's `avatar_url` in LiveKit `metadata` so camera-off tiles render photos
without extra fetches (parsed by `src/lib/calls/callMetadata.ts`).

### Native action tokens

`signCallAction(callId, userId)` mints `exp.hmac` tokens (HMAC-SHA256 over
`veyra-call:{callId}:{userId}:{exp}`, 15 min TTL, constant-time verify).
Secret: `CALL_ACTION_SECRET`, falling back to `LIVEKIT_API_SECRET`, then
`SUPABASE_SERVICE_ROLE_KEY`. Tokens travel inside FCM data payloads only.
`POST /api/calls/native-action` is rate-limited per IP and still enforces
conversation membership inside `applyCallAction`.

### Webhook security

`POST /api/calls/webhook` (registered before the auth gate) verifies the
HS256 signature (constant-time), the `iss` claim when present, the `sha256`
claim against the raw body (needs `req.rawBody`, captured by the global
`express.json` verify hook), and rejects JWTs expired beyond a 10-minute
skew as a replay guard. Update the LiveKit webhook URL to point here.

## Android native incoming calls

Sources live in `native/android/app/src/main/java/chat/veyra/mobile/` and are
installed into the generated Capacitor project by
`scripts/configure-android-calls.mjs` (both Android workflows, after
`cap sync`); `android/` itself is gitignored/regenerated.

| File | Role |
| --- | --- |
| `VeyraFirebaseMessagingService.java` | The app's single FCM service. `type=veyra_call` → native ring; `type=veyra_call_update` → stop ring; everything else forwards to the Capacitor push plugin. Whole handler is crash-armored. |
| `IncomingCallManager.java` | Pending/accepted call state (SharedPreferences, cold-start safe); foreground calls deferred to React. Arbitrates the single ring owner and current pending state (`isCallRinging`). |
| `VeyraConnectionService.java` | Self-managed Telecom `ConnectionService`: system ongoing-call UI (quick-settings chip, audio routing). Phone account registers `tel` scheme/address + `CAPABILITY_VIDEO_CALLING`; video state uses `VideoProfile.STATE_*` (there are no `Connection.VIDEO_STATE_*` constants). |
| `IncomingCallService.java` | Foreground service owning the guaranteed ring surface: CallStyle notification with Accept/Decline, full-screen intent, ring timeout. Caller avatar fetched off-thread (https-only, capped, sampled). |
| `IncomingCallActivity.java` | Native full-screen lock-screen call screen with caller photo and circular Accept/Decline buttons. |
| `CallActions.java` / `CallActionReceiver.java` | Backend accept/decline/expire via HMAC token; accept persists the handoff and launches the app. |
| `VeyraCallBridgePlugin.java` | Capacitor bridge: scoped media permissions, accepted-call handoff, ongoing-call notification, native ring dismiss, full-screen-intent grant check/settings, crash-report readback. |
| `VeyraApp.java` | Foreground tracking, phone-account registration (background thread), and the on-device crash logger (see Diagnostics). |

### Ring presentation: two surfaces, one ring, foreground first

Every invite presents **both** surfaces — Messenger pattern, because neither
alone is reliable:

1. `IncomingCallService` + `IncomingCallActivity`: guaranteed
   answer/decline UI wherever Android grants the full-screen intent
   (tappable heads-up CallStyle notification everywhere else).
2. Telecom self-managed connection: system ongoing-call UI on devices whose
   default dialer renders it. Many OEM dialers render **nothing** for
   self-managed connections, so Telecom acceptance must never suppress
   surface 1. The invite + registration run on a background thread —
   synchronous binder latency on the main thread previously delayed the
   service's `startForeground()` past Android's deadline.

Audible ringing has exactly one owner per call (Telecom connection vs
service claim via `isRingingFor` / `markServiceRinging`); the other stays
silent. Every settle path stops both owners and closes the activity.
`endCall`/`endAllCalls` stop the ring **before** `Connection.destroy()` —
destroy alone never re-enters `onDisconnect`, which leaked vibration
forever in 1.3.4.

**Start-foreground contract (1.3.9, learned from a captured crash):** the
service posts a bare typed `mediaPlayback` foreground notification as its
very first action in `onStartCommand`, before any parsing or guards —
stopping a `startForegroundService`-started service before calling
`startForeground()` crashes the process
(`ForegroundServiceDidNotStartInTimeException`), intermittently when
main-thread work queues ahead of it. The full CallStyle notification
replaces the bare one moments later. The emergency path uses the same
bare, typed notification (the untyped overload throws on Android 14+ when
the manifest declares a type). A fresh service instance receiving
`ACTION_DISMISS` stops without clearing pending state, and stopping the
service uses the live in-process instance only (no dismiss-intent
backstop, which created a racing instance).

**Stale-presentation guards:** Telecom binds and service starts are async.
Late arrivals re-check `isCallRinging(callId)` (pending prefs are the
source of truth, written before any presentation, cleared on settle):
stale connections return silently disconnected without ringing;
`answerActive`/`rejectActive` require `STATE_RINGING`.

### Accept handoff (ballistics-free launch)

1. FCM data message → `VeyraFirebaseMessagingService` → both surfaces ring.
2. Notification Answer/Decline are `PendingIntent.getActivity` targeting
   `IncomingCallActivity` with an `EXTRA_ACTION` auto-accept/decline
   (system-mediated launch, BAL-exempt). The activity acts (Telecom
   connection first when live, else the HMAC backend action), then launches
   `MainActivity` **from the foreground activity** — background-context
   `startActivity` is silently blocked on Android 10+, which previously
   stranded users after accepting from the background.
3. Accept persists `{call_id, conversation_id, video, caller_name, caller_id}`;
   `CallProvider` consumes it on cold start and resumes via
   `GET /api/calls/state`; `useCallRoom` fetches the token with `call_id`
   (`noteCallMediaJoin` records participation and flips ringing→active).

Decline works identically without opening the app. Force-stop is not
covered — Android blocks FCM delivery until the user launches the app again.

**Ring stops synchronously at tap time (local settle first):** both the
native `CallActions` decline/accept/expire paths and React's
`declineIncoming` stop every local ring surface *before* the backend HTTP
call, which is fire-and-forget afterwards. Deferring the stop to the HTTP
callback kept the phone vibrating for up to the 8s request timeout after
the user had already declined (the full-screen activity had finished while
the service's repeating vibration waveform kept running), and the web
ringtone's async start (after the native-bridge check) could resurrect a
ringtone + repeating `navigator.vibrate` *after* a fast decline — the
provider now guards that start with a generation counter bumped by every
stop, and `callTones` caps both ringtone and ringback at 50s as a backstop
so a lost owner can never vibrate forever. Ring TTLs are aligned end to
end at 45s (server `CALL_RING_TTL_MS`, the `ring_ttl_ms` FCM payload field,
native defaults, and the web incoming-screen timeout).

### Diagnostics (crash logger)

`VeyraApp` installs an uncaught-exception handler that persists the stack
trace to SharedPreferences (`veyra_crash`) and chains to the previous
handler. On next launch, `CallProvider` reads it via the bridge
(`getCrashReport`, exactly once) and shows a copyable "Last crash report"
dialog — no adb required. Ring-path entry points (FCM handler, service,
Telecom callbacks, activity) additionally catch `Throwable`, log under the
`VeyraCall` tag, and degrade to fallback surfaces.

### FCM payloads

Data-only, high-priority, TTL 45s, collapse key per call — no
`notification` block, so Android never renders a plain notification for
rings (`sendCallRingToUsers` in `server/services/notifications.mjs`):

```
type=veyra_call, call_id, conversation_id, video, caller_id, callee_id,
caller_name, avatar_url, action_token, api_url[, ring_ttl_ms]
```

`sendCallUpdateToUsers` sends `type=veyra_call_update` + `call_id` +
`conversation_id` + `action` on every terminal transition so native rings
stop even when the app never opened. It uses the same per-call collapse
key as the ring, so a terminal update replaces a still-queued ring on FCM
instead of being delivered after it and resurrecting a stale ring.

### Permissions & compatibility

- Manifest (via configure scripts): `USE_FULL_SCREEN_INTENT`,
  `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `VIBRATE`,
  `WAKE_LOCK`, `MANAGE_OWN_CALLS`, plus `CAMERA`/`RECORD_AUDIO`.
- Android 14+ denies full-screen intent to sideloaded apps by default;
  `CallProvider` nudges once via `canUseFullScreenIntent`. Without the
  grant, the heads-up CallStyle notification and (where supported) the
  Telecom system UI remain.
- Notification channels: `veyra_incoming_calls` (HIGH),
  `veyra_ongoing_calls` (LOW persistent "Ongoing call" card).
- Known hosting limit: TURN relay port ranges cannot be forwarded through
  Altare sandbox allocations, so symmetric-NAT users get srflx/direct ICE
  best-effort; do not promise full TURN relay on this hosting.

## Frontend

- `CallProvider` (`src/components/chat/calls/CallProvider.tsx`) — app-level
  call state (mounted in `App.tsx`, never inside chat panes, so calls
  survive navigation): incoming screen, active session, minimized card,
  `call_sessions` subscription driving convergence, native handoff,
  ongoing-call notification sync, crash-report dialog.
- `useCallRoom` — LiveKit room lifecycle with a serialized publish chain
  (mic/camera/screen toggles can't cancel each other), device switching,
  permission preflight, muted-publication filtering (a muted camera track
  counts as off, so peers see the avatar fallback — never a black frame),
  and **quality defaults**: 64kbps Opus voice (DTX/RED), simulcast
  (720p/360p/180p layers), `balanced` degradation (faces stay sharp on
  constrained uplinks), capped encodings (video 3.2M mobile / 4.5M desktop
  at up to 60fps, screen share 4M), and flat capture options — echo
  cancellation/noise suppression/AGC, 1080p@60 (ideal) capture on phones
  and desktops (Android WebView HALs ignore portrait resolution requests
  and deliver landscape sensor modes, verified on-device). (Nested `{audio:{...}}`/`{video:{...}}` option shapes are
  silently ignored by the SDK — a bug that disabled mic processing and the
  mobile camera cap until 1.3.9-era fixes.) Full-screen remote video is
  Messenger-framed receiver-side: a zoomed-out (0.68×) contained frame over
  a blurred full-bleed fill, simulating arm's-length distance (head and
  chest in frame) for any source aspect.
- **Messenger-style UI** (`CallView.tsx`): remote video fills the screen
  (zoomed-out framing above); self-view is a draggable top-right PiP
  (portrait 4:5, ~128px wide on mobile — a readable tile, not a pill —
  landscape on larger screens); controls are floating
  circles centered at the bottom with a large red end button; header and
  controls auto-hide during 1:1 video (any pointer activity restores
  them); camera-off/waiting states center a large circular avatar over a
  blurred photo; group calls use a full-height grid. Tiles show profile
  photos from token metadata (`avatarUrl`), falling back to initials.
- `src/lib/calls/callApi.ts` — REST client; `callToken.ts` — token request
  (incl. `call_id`/`initiator`); `nativeCallBridge.ts` — bridge wrapper
  (no-ops off Android); `callMetadata.ts` — token metadata parser (tested).
- `ChatView.tsx` — call-history timeline rows, `refreshCallState` on open.
  `FriendsList.tsx` — missed-call indicators.

## Environment

See `.env.example`: `LIVEKIT_URL`, `LIVEKIT_WSS_URL` (preferred),
`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `TURN_URL`/`TURN_USERNAME`/
`TURN_PASSWORD`, `CALL_ACTION_SECRET` (optional). The LiveKit webhook URL
must point at `/api/calls/webhook` for participant sync and voice-channel
occupancy. Token endpoint validates membership server-side (DM/group via
`conversation_members`, voice channels via server membership +
`VIEW_CHANNEL`) and never trusts client-supplied identity.
