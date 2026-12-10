# Veyra

Veyra is a real-time messaging application with web, Windows desktop, and Android clients — one deployed web app, three shells. It covers global chat, announcements, 1:1 DMs (including message requests), group chats, full Discord-style servers (categories, text/voice channels, threads, roles with permission bitfields, invites, custom emoji/stickers, audit log), polls, reactions, replies, pins, mentions, voice/video calls, presence/typing, media attachments, and Firebase push notifications.

This README is written from the code as of the 1.3.9 release. Where older docs disagreed with the code, the code won. Historical release notes live in `Releases.md`; operational deep-dives live in `docs/`.

## Architecture at a glance

```
Android (Capacitor shell) ─┐
Desktop (Electron shell)   ├─► https://veyra-pink-mu.vercel.app  (only host; sin1)
Web                        ┘        │
                                    ├─ static frontend (Vite build)
                                    └─ /api/* → one Vercel function
                                         api/index.js → server/core/vercel-handler.mjs → createApp()
                                              │
                                              ├─ PostgreSQL primary (Altare, Singapore) — source of truth
                                              ├─ 4 streaming read replicas (2×SG, 2×AMS), geo-routed SELECTs
                                              ├─ Bucket API (Altare) for object storage, Supabase Storage fallback
                                              ├─ Supabase Realtime broadcast + presence (transport only)
                                              ├─ LiveKit SFU + coturn (Altare sandbox) for call media
                                              └─ Redis + Altare Queues (optional accelerators, degrade cleanly)
```

Self-hosting works too: `npm start` serves the built frontend and API from one Node process.

Key design rules, all enforced in code:

- **PostgreSQL is authoritative.** Redis and queues are accelerators/retry layers only; every path degrades cleanly without them.
- **`supabase.from()` is a facade, not PostgREST.** It calls `POST /api/data` (`MariaQuery`); `supabase.rpc()` calls `POST /api/rpc`. Supabase Auth is never used; Supabase provides Realtime transport/presence (and Storage fallback) only. The `mariadb` names in topics/payloads are a legacy wire contract.
- **`/api/data` and `/api/rpc` are the security boundaries.** Row policies, insert rules, and protected columns live server-side (`server/api/data/`); the frontend's role/UI gating is cosmetic.
- **Realtime is an invalidation hint, not data transport.** Broadcasts carry routing keys (plus a whitelisted record for message inserts); clients refetch authoritative rows and resync fully on reconnect.
- **Encryption is server-side at rest, never end-to-end.** Message content and poll questions are AES-256-GCM encrypted with server keys; the API holds the keys and decrypts for authorized reads.

## Stack

| Layer | Tech |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui + Radix, React Router, React Query, zustand |
| Backend | Node.js 20+, Express 5, plain JavaScript ES modules (`.mjs`) |
| Database | PostgreSQL 14+ (production). MariaDB dialect remains for self-hosting |
| Auth | Custom API auth (scrypt passwords, hashed session tokens, HttpOnly cookie / native Bearer) |
| Storage | Self-hosted bucket API (`BUCKET_API_URL`) preferred; Supabase Storage fallback |
| Realtime | Custom change broadcasts over Supabase Realtime (prod) or optional WebSocket hub; presence/typing over Supabase presence or WS presence |
| Calls | LiveKit (SFU) + coturn TURN, self-hosted; native Android Telecom ConnectionService + full-screen activity for closed-app ringing |
| Push | Firebase Cloud Messaging (HTTP v1) to `native_push_tokens` |
| Optional | Redis (cache/coalescing/rate limits/outbox/EZMSG), Altare Queues (notification delivery) |

## Quickstart

Prerequisites: Node.js ≥ 20 and npm. PostgreSQL 14+ for the database (or MariaDB for the legacy dialect).

```bash
npm ci
cp .env.example .env.local   # fill in; see Environment below
npm run db:migrate           # applies database/schema.postgres.sql (or schema.sql when USE_MARIADB=true)
npm run dev                  # Vite on http://localhost:8080 + API on http://127.0.0.1:3001 + WS relay on :25397
```

Open http://localhost:8080, sign up, and confirm via the email link (Sequenzy) — or create a verified test user directly in the database. First login routes through the username-setup gate.

Grant yourself the first admin (no admin exists on a fresh database):

```bash
npm run db:grant-role        # see server/scripts/grant-role.mjs for exact flags
```

Common commands:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite + API + standalone realtime server (concurrently) |
| `npm start` | Production Node server (serves `dist/` + API) |
| `npm run build` | Frontend build to `dist/` |
| `npm run lint` | ESLint |
| `npm test` | Server unit tests (`node --test`) + frontend Vitest (`src/**/*.test.ts`) |
| `npm run db:migrate` | Apply schema for the configured dialect (idempotent) |
| `npm run db:encrypt:messages` | Encrypt existing plaintext message fields (`-- --dry-run` to preview) |
| `npm run queue:worker` | Reference Altare queue worker |
| `npm run desktop:dev` / `desktop:build` | Electron shell / Windows NSIS installer |
| `npx tsc --noEmit -p tsconfig.json` | Full typecheck (use the direct binary; the `npx tsc` wrapper can mask output on some setups) |

Before calling a change done, run the gates that match it — for most changes: `npm run lint`, `npm test`, `npm run build`, and the direct-binary typecheck.

Android: the Capacitor shell loads the deployed web app (`capacitor.config.ts` → `server.url`), so there is no separate mobile build of the frontend; native call/FCM/icons/permissions layers are injected into the generated `android/` project by `scripts/configure-android-*.mjs` at APK build time (sources in `native/android/`). Desktop: Electron shell in `desktop/` loads the same deployment, stores the session token via `safeStorage`, and handles `veyra://pair` deep links.

## Environment

Copy `.env.example` to `.env.local` (gitignored). Server-only secrets must never carry a `VITE_` prefix or reach client code.

**Required for a working local/prod setup**

| Variable | Purpose |
| --- | --- |
| `USE_MARIADB=false` | Select PostgreSQL (any other value, including unset, selects MariaDB) |
| `POSTGRES_HOST/PORT/DATABASE/USER/PASSWORD` | Primary database (MariaDB: `MARIADB_*` equivalents) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Realtime broadcast/presence + server topic digests |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser Supabase client (transport only; Auth disabled) |
| `APP_URL` | Public origin for OAuth redirects, email links, pairing URLs (falls back to `VITE_APP_URL`) |
| `MESSAGE_ENCRYPTION_KEY` | Base64 32-byte AES key. Without it, content is stored plaintext with a startup warning |

**Feature-gated**

| Variable | Purpose |
| --- | --- |
| `BUCKET_API_URL`, `BUCKET_TOKEN` | Self-hosted bucket API (both set → bucket storage; else Supabase fallback) |
| `FCM_SERVICE_ACCOUNT_JSON` | Firebase service account for native push (unset → push delivery disabled) |
| `LIVEKIT_URL` / `LIVEKIT_WSS_URL`, `LIVEKIT_API_KEY/SECRET`, `TURN_URL/USERNAME/PASSWORD` | Calls. `LIVEKIT_WSS_URL` wins for https pages |
| `CALL_ACTION_SECRET` | HMAC key for native call action tokens (falls back to `LIVEKIT_API_SECRET`, then the Supabase service role key) |
| `GOOGLE_CLIENT_ID/SECRET` | Google sign-in (`APP_URL/api/auth/google/callback` must be registered) |
| `SEQUENZY_API_KEY` | Transactional email (confirm/reset links) |
| `HCAPTCHA_SECRET` + `VITE_HCAPTCHA_SITE_KEY` | hCaptcha on auth forms (both set or neither; mismatch fails config checks) |
| `VITE_GIPHY_API_KEY` | GIF picker |
| `REDIS_URL`, `REDIS_EZMSG=true` | Optional Redis acceleration; EZMSG write-behind (never on Vercel) |
| `ALTARE_QUEUE_URL/TOKEN`, `QUEUES_WORKER_SECRET` | Optional notification queue + worker delivery secret |
| `PURGE_CRON_SECRET` | Gates `POST /api/maintenance/purge-expired-attachments` for cron callers |
| `POSTGRES_READ_URL`, `POSTGRES_READ_URL_SG`, `POSTGRES_READ_URL_AMS`, `POSTGRES_READ_POOL_SIZE` | Geo read replicas (see `docs/postgres.md`) |
| `DISABLE_REGIONAL_DB=true` | Kill switch: ignore all read replicas |
| `WS_TICKET_SECRET`, `REALTIME_SECRET`, `REALTIME_PORT`, `REALTIME_WS_ENABLED`, `VITE_REALTIME_WS_URL`, `VITE_REALTIME_TOKEN` | Optional custom WebSocket realtime (off by default on `*.vercel.app`) |
| `ATTACHMENT_RETENTION_DAYS` | Attachment purge retention; unset/0 disables purging (attachments kept indefinitely) |
| `LEGACY_POSTGRES_URL` | One-time legacy import only; remove afterwards |

Full details: `docs/services.md` (inventory), `docs/postgres.md` (databases), `docs/redis.md`, `docs/queues.md`, `docs/storage.md`, `docs/calls.md`.

## Repository map

- `src/` — React frontend. Entry `src/main.tsx` → `src/App.tsx` (all chat routes share the single `ChatLayout` shell so panes never remount; `CallProvider` is mounted at app level so calls survive navigation). Pages in `src/pages/`; chat surface split under `src/components/chat/` (composer, dialogs, messages, media, calls, server-settings); UI primitives in `src/components/ui/` (shadcn); domain logic in `src/lib/` (api, chat, media, calls, realtime, notifications, admin); hooks in `src/hooks/`; the Supabase façade in `src/integrations/supabase/` (`client.ts` proxy, `client-core.ts`, `data-api.ts`, `api-realtime.ts`, `types.ts`).
- `server/` — Express backend, plain `.mjs`: `core/` (app factory + routes, dual-dialect DB pool with SQL translation and regional read pools, entrypoints), `api/` (`data/` split into schema/policies/validation/queries/filters/ezmsg, `rpc/` split by domain — admin, conversations, dm, friend-codes, permissions, polls, receipts, servers, shared — plus `auth/` split into shared/routes/google/native/email), `realtime/` (change fan-out, WS hub/tickets/relay), `services/` (redis, notifications/FCM, encryption, storage, queues, calls, link preview), `maintenance/`, `scripts/`.
- `database/` — `schema.postgres.sql` (canonical, 47 tables) and `schema.sql` (MariaDB mirror; table sets are identical). Schema changes go in both, then `npm run db:migrate`.
- `api/index.js` — Vercel entrypoint re-exporting the app factory. `vercel.json` rewrites `/api/*` to it (region `sin1`).
- `native/android/` — tracked Java sources for Android incoming calls (Telecom ConnectionService, call service/activity, FCM service, Capacitor bridge), installed into the generated project by `scripts/configure-android-calls.mjs` during APK builds.
- `desktop/` — Electron main/preload/updater. `scripts/` — queue worker, Android configure scripts, load/bucket tooling, icon generation. `supabase/` — historical migrations/functions ( do not add app schema here); only Storage/Realtime configuration remains relevant.

## Security model in one paragraph

`/api/data` (table allowlist + per-table row policies + insert rules + protected columns) and `/api/rpc` (membership/permission checks per action) are enforced server-side for every request; all SQL is parameterized with validated identifiers; passwords use scrypt, session/email/native tokens are stored only as SHA-256 hashes, and browser sessions ride an HttpOnly cookie. Media reads are membership-checked and signed; browsers only ever see short-lived signed URLs, never storage credentials. Role/UI gating in the frontend is cosmetic — never rely on it. Optional layers (Redis, queues) must never become required for correctness.

## Deployment & releases

- **Web/API:** Vercel is the only host (`veyra-pink-mu.vercel.app`, `sin1`). Pushing `main` deploys the frontend and the single `/api` function. `npm start` self-hosts identically.
- **Releases:** push a `vMAJOR.MINOR.PATCH` tag; `.github/workflows/release.yml` builds the Windows installer and signed Android APK, generates `latest.json`, and publishes the GitHub release. Bump only `version` in `package.json` for web-only releases; bump `minAppVersion` too only when the native shell changes. Add the `Releases.md` section at the top, tag, push main + tag, then verify the published assets exist. Details in `Releases.md`.

## Documentation

- `docs/admin.md` — app roles, admin dashboard, badges/verified servers, audit logs, first-admin bootstrap.
- `docs/calls.md` — LiveKit call lifecycle, tokens, Android native ringing, Messenger-style UI, quality defaults.
- `docs/database-replication.md` — replica/backup strategy and cutover notes.
- `docs/message-encryption.md` — at-rest encryption format, rotation, backfill.
- `docs/notifications.md` — push-only notifications, preferences, FCM, digests.
- `docs/postgres.md` — dialect selection, SQL translation layer, regional read routing, schema/migrations.
- `docs/queues.md` — Altare Queues contract and worker.
- `docs/redis.md` — read cache, coalescing, rate limits, realtime streams/outbox, EZMSG.
- `docs/regional-database.md` — geo-routed read replicas (SG/AMS) and the kill switch.
- `docs/services.md` — every external/self-hosted service, what it does, resilience behavior.
- `docs/storage.md` — bucket API vs Supabase Storage, upload/read signing, purge.
- `Releases.md` — release history and the release process.
