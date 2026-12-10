# Regional database & read replicas

Production PostgreSQL runs one read-write primary in Singapore with four
physical streaming read replicas (2× Singapore, 2× Amsterdam) serving
user-facing SELECTs close to Vercel's edge functions (the app runs in
region `sin1`). All routing is app-side in `server/core/db.mjs`; the
replication contract itself is in `docs/database-replication.md`.

## How routing works

- **Region detection:** `server/core/app.mjs` reads `x-vercel-ip-country`
  per request and stores the result (`sg` / `ams` / other) in an
  `AsyncLocalStorage` (`regionStore`, `regionForCountry` in `db.mjs`).
- **Pool selection (`readPool()`):** the request's region pool
  (`POSTGRES_READ_URL_SG` / `POSTGRES_READ_URL_AMS`) wins; otherwise the
  default replica pool (`POSTGRES_READ_URL`); otherwise the primary.
  Within a region, comma-separated replica URLs form a pool set and the
  least-busy node serves each query (score ≈ queued×1000 + active +
  jitter, from pool stats).
- **What uses replicas:** user-facing SELECTs in the data layer
  (`server/api/data/queries.mjs` count/list reads). **Writes and
  consistency-sensitive reads always use the primary** — post-write
  lookups, realtime recipient resolution, membership/permission checks
  inside write paths, and all RPC mutations. Replica lag is only visible
  as briefly stale reads, never lost writes.
- **Kill switch:** `DISABLE_REGIONAL_DB=true` ignores every
  `POSTGRES_READ_URL*` and serves all reads from the primary (startup
  warning logs when set). Use it the moment a replica tier misbehaves.

## Configuration

| Variable | Purpose |
| --- | --- |
| `POSTGRES_READ_URL` | Default read replicas (comma-separated), any region |
| `POSTGRES_READ_URL_SG` | Singapore replicas for SG-region requests |
| `POSTGRES_READ_URL_AMS` | Amsterdam replicas for AMS-region requests |
| `POSTGRES_READ_POOL_SIZE` | Max connections per replica pool (default 2) |
| `DISABLE_REGIONAL_DB=true` | Bypass all replicas; primary serves everything |

Replica pools are Postgres-only (ignored on the MariaDB dialect).

## Requirements & failure behavior

- Replicas must be **physical streaming replicas of the same primary**
  with identical schema. Apply `npm run db:migrate` to the primary and
  let replicas replay before shipping code that reads new columns.
- There is **no automatic per-query fallback**: pool choice happens at
  query time, so an unreachable replica surfaces errors on the reads
  routed to it until the replica recovers or the kill switch is flipped.
  Keep replica credentials/URLs out of `VITE_*` variables — they are
  server-only connection strings.
- Read-your-writes within a single request is safe (writes return
  primary-fetched rows); cross-request read-after-write can lag by
  replication delay (typically milliseconds, unbounded under load).
  The Redis read cache (2s) and client realtime resync mask most of this
  in normal use.
