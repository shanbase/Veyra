# Services & infrastructure

Everything Veyra depends on, what each service is used for, and where it
runs. Deep-dives: `docs/postgres.md`, `docs/regional-database.md`,
`docs/storage.md`, `docs/redis.md`, `docs/queues.md`, `docs/calls.md`,
`docs/notifications.md`.

## Hosting topology

| Where | What | Notes |
| --- | --- | --- |
| **Vercel** (`sin1`) | The only web/app host: static frontend + one serverless function for all `/api/*` (`vercel.json` rewrites, `api/index.js`). | `veyra-pink-mu.vercel.app`. Android and desktop shells load this deployment only — there is no failover origin. Altare App Hosting for web is retired. |
| **Altare (Singapore)** | PostgreSQL primary (read-write) + bucket API host. | `docs/database-replication.md`. |
| **Altare (SG ×2, Amsterdam ×2)** | Physical streaming read replicas for geo-routed SELECTs. | `docs/regional-database.md`. |
| **Altare sandbox** | LiveKit SFU + coturn for call media (supervisor, no Docker). | Media ports are allocated 1:1; TURN relay ranges cannot be forwarded — see `docs/calls.md`. |
| **Self-hosted Node** | `npm start` serves `dist/` + API on one port (default 3001, loopback) with the optional `/ws` hub attached. | Used for local dev and any non-Vercel deployment; `server/core/index.mjs`. |

## Self-hosted / first-party services

| Service | Used for | Code |
| --- | --- | --- |
| PostgreSQL primary + replicas | All app data (auth, profiles, chat, servers, polls, calls…). Schemas in `database/`. | `server/core/db.mjs` |
| Bucket API (`shanbase/postgresql`) | Object storage when `BUCKET_API_URL`+`BUCKET_TOKEN` set: bytes on disk, index in Postgres. Buckets `avatars`, `banners`, `chat-images`, `chat-videos`, `chat-voice`. | `server/services/storage.mjs`, routes in `server/core/app.mjs` |
| LiveKit + coturn | Call media, voice channels. API only mints JWTs; media never touches Vercel/DB. | `server/services/calls.mjs`, token/webhook in `server/core/app.mjs` |
| Redis / Valkey (optional) | Read cache, singleflight, shared rate limits, role/unread caches, realtime streams, EZMSG write-behind. | `server/services/redis.mjs`, `docs/redis.md` |
| Altare Queues (optional) | Notification-delivery jobs via HTTP queue; inline fallback always available. | `server/services/queues.mjs`, `docs/queues.md` |
| Custom WS relay (optional) | WebSocket fan-out of db-change events + presence/typing when clients prefer `/ws` (same-origin or `VITE_REALTIME_WS_URL`); per-user HMAC tickets. Off by default on `*.vercel.app`. | `server/realtime/ws-hub.mjs`, `ws-ticket.mjs`, `websocket-relay.mjs` |

## External services

| Service | Used for | Env vars |
| --- | --- | --- |
| **Supabase** | Realtime broadcast + presence (**always required** — the production transport on Vercel). Storage only as fallback when bucket env is unset. Auth is never used. | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` |
| **Firebase (FCM)** | Native Android push, HTTP v1 with service-account JWT. Data-only high-priority messages for call ringing. | `FCM_SERVICE_ACCOUNT_JSON` (+ `google-services.json` in CI for the Android build) |
| **Sequenzy** | Transactional email: signup confirmation + password reset tokens (2h expiry). | `SEQUENZY_API_KEY` |
| **Google OAuth** | Sign-in with Google; callback `APP_URL/api/auth/google/callback` must be registered in Google Cloud. Identities stored by Google `sub`. | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| **hCaptcha** | Bot protection on signup/login/forgot. Configured → required; half-configured → startup error. | `HCAPTCHA_SECRET`, `VITE_HCAPTCHA_SITE_KEY` |
| **GIPHY** | GIF picker search. | `VITE_GIPHY_API_KEY` |

## Resilience behavior

- **Primary database:** `server/core/db.mjs` circuit-breaks after 3
  consecutive connectivity failures (traffic or the 60s probe), fails fast
  instead of stacking timeouts, retries every 2 minutes, and restores on
  first success. On PostgreSQL (production), a down primary also raises
  **automatic maintenance mode**: `/api/maintenance` reports
  `{maintenance:true, reason}` (overriding `MAINTENANCE_MODE=false`) and
  the web app shows the maintenance screen. MariaDB outages only trip the
  breaker.
- **Read replicas:** routed per-request by geo region, least-busy first;
  no automatic per-query fallback — flip `DISABLE_REGIONAL_DB=true` to
  shed a bad tier (`docs/regional-database.md`).
- **Redis:** best-effort; repeated connection failures disable it for a
  cooldown, then it re-probes. All features fall back to database paths.
- **Queues:** publish failures fall back to inline execution; the deliver
  endpoint is secret-gated (`docs/queues.md`).
- **Realtime:** clients prefer the WS transport when available and fall
  back to Supabase broadcast; missed events are healed by history refetch
  on reconnect (broadcasts are hints, not data).
- **Storage:** bucket API preferred with Supabase fallback at the env
  level (both unset → upload/read routes error by design; there is no
  silent third provider).

## Data flow cheat-sheet

- **Message send:** client → `/api/data` insert (EZMSG queue when enabled)
  → DB write → scoped realtime broadcast + push fan-out. Media bytes go
  browser → object storage presigned PUT in parallel; the DB stores only
  canonical media references, signed at render time.
- **Media read:** canonical reference → `/api/storage/chat-read` verifies
  conversation membership → short-lived signed URL (bucket HMAC or
  Supabase). Avatars/banners are public URLs on both providers.
- **Call:** token minted by API → media flows client ↔ LiveKit/coturn
  directly; lifecycle state stays in Postgres and converges via
  `call_sessions` broadcasts + FCM call payloads (`docs/calls.md`).

## Secrets rule

Everything above is server-side only. The browser receives exactly the
`VITE_*` values (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`,
`VITE_HCAPTCHA_SITE_KEY`, `VITE_GIPHY_API_KEY`, optionally
`VITE_REALTIME_WS_URL`). Database credentials, bucket tokens, encryption
keys, FCM/HMAC secrets, and queue/Redis URLs must never carry a `VITE_`
prefix or appear in client code or logs.
