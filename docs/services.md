# Services & infrastructure

Everything Veyra depends on, what each service is used for, and where it runs.

## Self-hosted on Altare

| Service | Used for | Notes |
| --- | --- | --- |
| **Altare App Hosting** | ~~Hosts the web app + Node API~~ — **retired for web traffic**. The deployment may still exist but nothing should point at it. | `veyra.go.altare.global` is no longer a failover origin. |
| **Vercel** | The **only** web/app host: static frontend + serverless `/api/*` functions. | `veyra-pink-mu.vercel.app` — primary host for web, Android, and desktop. |
| **PostgreSQL** | Application datastore — auth users/sessions, profiles, conversations, messages, polls, etc. Single read-write primary in Singapore plus 4 streaming read replicas (2× SG, 2× Amsterdam) for geo-routed SELECTs. | `database/schema.postgres.sql`. `USE_MARIADB=false npm run db:migrate` applies it. Replicas: `docs/regional-database.md`. |
| **MariaDB** | ~~Application datastore~~ — **retired**; the `USE_MARIADB=true` dialect remains in the code for self-hosting only. | `database/schema.sql` retained for the legacy dialect; `docs/postgres.md` covers both. |
| **Redis / Valkey** | Read cache, request coalescing, shared rate limits, EZMSG write-behind queue (`REDIS_EZMSG=true`), realtime outbox, maintenance flag. | Optional/best-effort — the database stays authoritative; `docs/redis.md`. |
| **Bucket API** (`shanbase/postgresql` — embedded Postgres + object API) | Avatars, banners, chat images/videos/voice/files when `BUCKET_API_URL`+`BUCKET_TOKEN` are set. Object bytes on disk, Postgres index. | Buckets: `avatars`, `banners`, `chat-images`, `chat-videos`, `chat-voice`. See [storage.md](storage.md). |
| **Altare Queues** | Optional background jobs (notification delivery) via `ALTARE_QUEUE_URL`/`ALTARE_QUEUE_TOKEN`. | Disabled-by-default fallback runs inline; `docs/queues.md`. |
| **Firebase (FCM)** | Native Android push notifications (`FCM_SERVICE_ACCOUNT_JSON`). | Device tokens in `native_push_tokens`; per-user modes and digest respected. |

## External services

| Service | Used for | Env vars |
| --- | --- | --- |
| **Supabase** | **Realtime transport + presence** (always required) — scoped database change notices, typing indicators, online status. Also the only realtime transport on Vercel (serverless cannot host WebSockets). **Storage** only as fallback when `BUCKET_API_URL`/`BUCKET_TOKEN` are unset. | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` |
| **Custom realtime relay** (optional) | WebSocket fan-out of the same `db-change` events via Redis pub/sub (`veyra:realtime:events`), plus **presence and channel broadcast** (typing) when the relay supports the `presence-*`/`broadcast` message types — the self-hosted relay in `shanbase/postgresql` does. Clients use it when `VITE_REALTIME_WS_URL` is set or same-origin `/ws` exists; db-change falls back to Supabase Realtime on failure, and presence/typing fall back to Supabase presence channels when the WS transport is unavailable. Requires `REDIS_URL` on both API and relay. | `REDIS_URL`, `WS_TICKET_SECRET` (per-user `?ticket=` auth; legacy `REALTIME_SECRET`+`VITE_REALTIME_TOKEN` still honored by the `shanbase/postgresql` relay), `REALTIME_PORT`, `VITE_REALTIME_WS_URL` |
| **Sequenzy** | Transactional email — verification and password reset (`transactional:send`). | `SEQUENZY_API_KEY` |
| **Google OAuth** | "Sign in with Google" — Web application client, redirect `APP_URL/api/auth/google/callback`. Identities stored in the database by Google `sub`. | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| **Firebase Cloud Messaging** | Native Android push (`FCM_SERVICE_ACCOUNT_JSON` + `google-services.json` in CI). | `FCM_SERVICE_ACCOUNT_JSON` |
| **hCaptcha** | Bot protection on auth forms. | `VITE_HCAPTCHA_SITE_KEY`, `HCAPTCHA_SECRET` |
| **GIPHY** | GIF picker in chat (`VITE_GIPHY_API_KEY`; public beta fallback). | `VITE_GIPHY_API_KEY` |

## Resilience behavior

- **Redis:** after 3 consecutive connection failures it is disabled for 5 minutes; all helpers fall back to the database path, then a fresh probe retries automatically (`server/services/redis.mjs`).
- **Primary database:** `server/core/db.mjs` runs a circuit breaker — 3 consecutive connectivity failures (traffic or the 60 s health probe) mark the pool down so queries fail fast instead of stacking 30 s connect timeouts. While down, a probe retries every 2 minutes and restores access on the first success. With `USE_MARIADB=false` (PostgreSQL primary — the production configuration) the outage also raises **automatic maintenance mode** — `/api/maintenance` returns `{ maintenance: true, reason }` and the web app shows the reason on the maintenance screen, overriding `MAINTENANCE_MODE=false`. A MariaDB-primary outage only trips the breaker (no maintenance screen).

## Data flow cheat-sheet

- **Message send:** client → `/api/data` insert → database write (+ EZMSG queue when enabled) → scoped Supabase Realtime broadcast → recipients. Media bytes go browser → object storage (bucket API or Supabase presigned PUT) in parallel.
- **Media read:** stored canonical URL → `/api/storage/chat-read` verifies conversation membership → presigned GET (bucket API HMAC URL or Supabase signed URL). Avatars/banners are public URLs on both providers.
- **Push:** message insert → notification fan-out → FCM token / desktop OS notification, filtered by per-user `*_mode` preferences and per-chat muting.

## Secrets rule

Everything in the "External services" and database rows is server-side only. Only `VITE_*`
variables (`VITE_SUPABASE_*`, `VITE_HCAPTCHA_SITE_KEY`, `VITE_GIPHY_API_KEY`) ship to the
browser. `BUCKET_TOKEN` is server-only — browsers only ever see short-lived HMAC-signed URLs.
