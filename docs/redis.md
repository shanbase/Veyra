# Redis in Veyra

Redis is an optional, best-effort acceleration/retry layer
(`server/services/redis.mjs`). The database remains the durable source of
truth for accounts, conversations, messages, and history. With `REDIS_URL`
unset or unreachable, the API falls back to direct database/Supabase
Realtime paths and stays correct; after repeated connection failures Redis
is disabled for a cooldown and re-probed automatically. Browser realtime
notices travel over Supabase Realtime broadcast or the optional WebSocket
relay; Redis credentials are never sent to clients.

## Configuration

```dotenv
REDIS_URL=redis://:***@redis-host:6379/0
REDIS_EZMSG=true   # opt-in write-behind; requires Redis AND a single self-hosted API replica (never on Vercel)
```

Server-only variables — never a `VITE_` prefix. One lazy client per warm
API instance.

## What Redis does

- **Read cache (`cachedRead`):** authenticated SELECT responses are keyed
  by user + table + full query payload (`veyra:v1:read:<table>:<hash>`),
  expire in ~5s, and values over 256 KB are not cached. Payloads over 2 KB
  are gzip-compressed before storage (`gz:` + base64) to cut Redis egress;
  smaller values are stored as plain serialized JSON. Writes bump a
  per-table epoch (`veyra:v1:epoch:<table>`) via `invalidateReadCache`,
  making prior entries unreachable; `conversation_members` and
  `user_roles` invalidations expand to dependents. **Decryption happens
  after cache reads** — Redis only stores ciphertext (see
  `docs/message-encryption.md`).
- **Singleflight (`coalesce`):** identical in-flight reads within one warm
  instance share one database query (per-process, capped).
- **Rate limiting (`consumeRateLimit`):** shared fixed-window counters
  under `veyra:v1:ratelimit:*`, incremented with expiry by a single atomic
  Lua script (TTL-less legacy keys self-heal). Used for the `/api/data`
  ceiling (600/min/user) and auth endpoint limits; in-memory fallback when
  Redis is absent.
- **Role cache (`cachedUserRoles`):** `veyra:v1:roles:<userId>` JSON with
  60s TTL plus a 15s in-memory layer; invalidated immediately on
  `user_roles` writes (`invalidateUserRole`).
- **Unread counts:** per-user hash `veyra:v1:unread:<userId>` (5-minute
  TTL) instead of a correlated `COUNT(*)` per conversation. Message
  inserts bump counters with one Lua script (only when the map is
  materialized); read receipts invalidate the map so the next read
  recomputes with a single `GROUP BY` (on a read replica when available).
- **Realtime durability:** change batches are appended to two bounded
  Redis streams before fan-out:
  - `veyra:v1:realtime:events` (cap ~100k entries) — consumed by the
    WebSocket hub (`veyra-hub` consumer group, `XREADGROUP`, acked after
    publish) so relay restarts redeliver at-least-once.
  - `veyra:v1:realtime-outbox` (cap ~10k) — Supabase broadcast batches,
    retried on later changes; drained in pages of 10 so a failing
    broadcast endpoint cannot multiply egress.
  Events are published to the legacy pub/sub channel
  `veyra:realtime:events` only as a fallback when the stream `XADD`
  fails, avoiding duplicate delivery in the normal path. Clients dedupe
  by message id and repair missed events from database history on
  reconnect — the streams are a retry aid, not a transaction log.
- **Conversation member cache:** recipient resolution for change events
  reads `veyra:v1:cmembers:<conversationId>` (20s TTL) behind a 20s
  in-memory layer, so hot conversations do not hit Redis on every
  published change.
- **EZMSG write-behind (opt-in):** message inserts queue in Redis
  (`veyra:v1:ezmsg:queue` → processing list, FIFO `RPOPLPUSH`) and drain
  to the database asynchronously (`server/api/data/ezmsg.mjs`), which
  also merges queued rows into immediate selects. Inserts are idempotent
  on the client-generated message `id` (duplicate key = already landed →
  ack without re-publishing). Transient failures retry with exponential
  backoff into `veyra:v1:ezmsg:retry`; permanent failures dead-letter to
  `veyra:v1:ezmsg:failed` (newest 1,000). Stats:
  `GET /api/admin/ezmsg-stats`. Disabled on Vercel
  (`REDIS_EZMSG=true` requires `!VERCEL`) and requires a **single**
  self-hosted API replica — drain flags and recovery are per-process.

## Operations

- Do not configure eviction that can drop the realtime streams before
  acknowledgement; monitor stream lengths, memory, and hit rates before
  scaling Redis resources.
- Never store secrets, attachments, passwords, session tokens, message
  plaintext, or large/permanent data in Redis (auxiliary caches hold
  schema metadata, role flags, and ciphertext reads only).
- Presence/typing deliberately stay on Supabase Realtime presence (or the
  WS hub presence channel when used) — Redis is not the presence store.
