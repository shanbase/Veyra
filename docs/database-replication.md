# Database replication & backup strategy

Veyra's production datastore is **PostgreSQL** (`USE_MARIADB=false`): one
read-write primary in Singapore plus four physical streaming read replicas
(2× Singapore, 2× Amsterdam) that serve geo-routed SELECTs. The MariaDB
dialect in `database/schema.sql` remains supported for self-hosting only;
there is no live replication or dual-write between dialects — cutover is a
planned one-shot migration (`server/scripts/migrate-to-postgres.mjs`,
already executed for production).

App-side read routing (which queries go to replicas, region selection, the
kill switch) is covered in `docs/regional-database.md`; dialect selection
and the SQL translation layer are in `docs/postgres.md`. This file covers
the replication/backup contract itself.

## Topology contract

- **Physical streaming replication.** Each replica is a copy of the entire
  primary cluster (`pg_basebackup` + continuous WAL streaming) — every
  database and role, no per-table filtering, no logical decoding slots to
  manage per table.
- **Replicas are read-only.** They accept no writes and run no side
  services (in particular, no bucket API — object bytes live on the
  primary host only; see `docs/storage.md`).
- **Writes always go to the primary.** Reads that must observe their own
  writes (post-write lookups, realtime recipient resolution, membership
  checks inside write paths) run on the primary pool in `server/core/db.mjs`.
  User-facing SELECTs in `server/api/data/queries.mjs` run through
  `readPool()`. Replica lag is therefore only visible as briefly stale
  reads (e.g. a just-sent message appearing a beat later from a replica
  read), never as lost writes.
- **Schema parity is mandatory.** Replicas must run the identical schema
  (`npm run db:migrate` against the primary before replicas catch up, or
  replicas will error on missing columns during the gap). Apply migrations
  primary-first, verify replica replay, then ship code that uses new
  columns.

## Backup & disaster recovery

Replication is availability/latency infrastructure, not backup: a dropped
table or bad migration replicates faithfully. The backup contract is:

- Regular `pg_dump` (or provider snapshots/PITR) of the primary, with
  retention independent of replica lifecycle. Test restores — an untested
  dump is a hope, not a backup.
- **Back up object bytes too.** The bucket API keeps only an index in
  Postgres (path/size/owner); the bytes are files under `BUCKET_DIR` on
  the primary host. A database restore without the matching file tree
  yields downloadable-nothing media references. Back up both, and keep
  them point-in-time consistent enough for the index to match the files.
- Encryption keys are part of the backup set: `MESSAGE_ENCRYPTION_KEY`
  (and previous keys) must be recoverable or restored message content is
  permanently unreadable ciphertext (see `docs/message-encryption.md`).

## Failure behavior

- **Replica lag/down:** reads routed to an unhealthy replica fail or stall
  on that pool — there is no automatic per-query fallback to the primary
  (pool selection happens at query time in `readPool()`). Remediation is
  operational: fix/replace the replica, or set `DISABLE_REGIONAL_DB=true`
  to bypass all replicas immediately. See `docs/regional-database.md`.
- **Primary down:** the API's circuit breaker fails fast and, on
  PostgreSQL, raises automatic maintenance mode (see `docs/services.md`).
  Replicas cannot be promoted automatically by the app; promotion is a
  manual operator action (promote a streaming replica, repoint
  `POSTGRES_HOST` env, restart/redeploy). Writes are unavailable until
  then by design — split-brain dual-primary is never attempted.
- **Dialect cutover (legacy):** MariaDB ↔ PostgreSQL moves are one-shot
  migrations (`migrate-to-postgres.mjs`, `db:import:legacy`), not a
  standing sync. Encrypted fields must be copied byte-identical
  (ciphertext) so the target's key decrypts them unchanged.

## What not to do

- Don't point `POSTGRES_READ_URL*` at a replica that isn't a physical
  streaming replica of the same primary (stale-schema or divergent-data
  reads will corrupt read paths silently).
- Don't run two primaries hoping replicas reconcile divergence — the app
  has no conflict resolution, and encrypted-content equality would break.
- Don't treat the Redis cache/outbox as durable storage (see
  `docs/redis.md`): the database is the only source of truth.
