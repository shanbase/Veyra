# Regional database & read replicas

Veyra's primary datastore is a single PostgreSQL 18 primary in Singapore
(`sg-sgp06.altare.global:25008`, database `veyra`). Four **physical streaming
read replicas** serve user-facing SELECTs from regions close to Vercel's edge
functions, cutting read latency for non-Singapore users while keeping all
writes on the primary.

## Topology

| Node | Altare name | Address | Region served | Slot |
| --- | --- | --- | --- | --- |
| Primary | Postgresql | `sg-sgp06.altare.global:25008` | Read-write primary + bucket API (`:26456`) | — |
| SG replica 1 | — | `sg-sgp07.altare.global:25437` | Asia, Middle East, Oceania | `veyra_sg1` |
| SG replica 2 | — | `sg-sgp04.altare.global:25374` | Asia, Middle East, Oceania | `veyra_sg2` |
| AMS replica 1 | — | `nl-ams04.altare.global:25212` | Europe, Americas, Africa | `veyra_ams1` |
| AMS replica 2 | — | `nl-ams03.altare.global:25215` | Europe, Americas, Africa | `veyra_ams2` |

All nodes run the same codebase: [`shanbase/postgresql`](https://github.com/shanbase/postgresql)
(`veyra-postgres`), a self-contained Node.js PostgreSQL supervisor. Replicas
run in **replica mode** (`PG_REPLICA_*` env vars) — they never accept writes
and do **not** run the bucket API (`BUCKET_PORT` stays empty; object bytes
live on the primary only).

Replication is **physical streaming replication**: the entire cluster
(every database, every role) is copied by `pg_basebackup`, then WAL streams
continuously. There is no logical decoding, no per-table filtering, and no
multi-master — replicas are strictly read-only (`pg_is_in_recovery() = true`).

## Primary-side configuration (auto-provisioned)

The primary's `.env` sets `PG_REPLICATION_USER`, `PG_REPLICATION_PASSWORD`,
and `PG_REPLICATION_SLOTS`. On every boot the app idempotently:

- creates/alters the `veyra_replicator` role (`LOGIN REPLICATION`,
  scram-sha-256),
- creates any missing physical replication slots,
- regenerates `pg_hba.conf` with `host replication` rules for the allowed
  CIDRs,
- writes `wal_level=replica`, `max_wal_senders=10`,
  `max_replication_slots=10`, `hot_standby=on` into `postgresql.conf`.

Primary health check:

```sql
SELECT client_addr, application_name, state, sent_lsn, replay_lsn
FROM pg_stat_replication;
SELECT slot_name, active FROM pg_replication_slots;
```

## Replica provisioning

Each replica is an Altare "Generic - Node.js" server (Debian container,
non-root). The startup command fetches `shanbase/postgresql@main`, runs
`npm install`, then `npm start`.

Replica `.env` essentials:

```bash
PG_PORT=<assigned port>
PG_LISTEN=*
PG_SSL=off
PG_REPLICA_HOST=sg-sgp06.altare.global
PG_REPLICA_PORT=25008
PG_REPLICA_USER=veyra_replicator
PG_REPLICA_PASSWORD=<replicator password>
PG_REPLICA_SLOT=veyra_sg1        # unique per node
PG_REPLICA_DB=postgres          # maintenance DB only — the whole cluster replicates
```

Notes:

- `PG_REPLICA_DB=postgres` is only the `pg_basebackup` connection doorway;
  the `veyra` database and all roles replicate automatically.
- `PG_REPLICA_*` must be in `.env` **before first boot** — otherwise the node
  initdb's a fresh standalone cluster and never basebackups.
- Success looks like: `[replica] bootstrapping` → `[basebackup]` →
  `standby.signal + primary_conninfo written` → postgres `entering standby
  mode` → `started streaming WAL from primary`.

### Adding another replica

1. Add its slot name to `PG_REPLICATION_SLOTS` on the primary and restart
   (the slot is auto-created).
2. Provision an Altare Node.js server near the target users with the `.env`
   above (its own slot name).
3. Verify `pg_is_in_recovery() = true` and `pg_stat_replication` on the
   primary shows the new streaming client.

## Application read routing (`server/core/db.mjs`)

The API creates read pools alongside the primary write pool:

| Env var | Serves |
| --- | --- |
| `POSTGRES_READ_URL` | Default replica for requests without a geo hint |
| `POSTGRES_READ_URL_SG` | Asia, Middle East, Oceania |
| `POSTGRES_READ_URL_AMS` | Europe, the Americas, Africa (everything else) |

Each variable accepts a **comma-separated list** of `postgres://` URLs — one
per node in the region. Every read picks the **least-busy node** (fewest
waiting + active pool connections, random tie-break), so traffic spreads
across both nodes in a region automatically.

Setting `DISABLE_REGIONAL_DB=true` bypasses **all** read replicas — every
query, including geo-hinted ones, uses the primary pool. Use it as a kill
switch when a replica tier is unhealthy; unset the `POSTGRES_READ_URL*`
variables instead if you only want to drop one region.

`server/core/app.mjs` middleware reads Vercel's `x-vercel-ip-country` header
and stores the mapped region in an `AsyncLocalStorage` (`regionStore`).
`readPool()` in `server/core/db.mjs` resolves per query: region pool →
default replica → primary.

What routes where:

- **Replica-eligible**: user-facing SELECTs in `server/api/data.mjs` (table
  reads, counts) and read-only RPCs in `server/api/rpc.mjs` (DM/group lists,
  admin stats).
- **Always primary**: all writes, auth/session checks, membership checks,
  receipt updates, transactions, and anything consistency-sensitive.

### Failure behavior

Each read pool tries its region's nodes in least-loaded order; connection
errors (ECONNREFUSED, timeouts, terminated connections, too many connections)
advance to the next sibling replica, and total replica failure falls back to
the **primary** pool — a dead replica degrades latency, never availability.
Query-level errors (bad SQL, constraint violations) still propagate.
Replica lag is sub-second under normal operation; realtime updates arrive via
Supabase broadcast regardless, so clients don't miss messages during brief lag.

## Which deployment benefits

| Frontend | API location | Read path |
| --- | --- | --- |
| `veyra.go.altare.global` (Altare) | Singapore, next to primary | Primary directly (~1 ms) — no geo header, default pool |
| `veyra-pink-mu.vercel.app` (Vercel) | Edge function near each user | `x-vercel-ip-country` → nearest region pair (~10–30 ms) |

Native Android/desktop apps default to the Vercel deployment
(`capacitor.config.ts`, `desktop/main.cjs` `APP_URLS`), so global users get
the regional path automatically; Altare remains the failover origin.

## Security notes

- Replica `pg_hba.conf` currently allows `0.0.0.0/0` scram-sha-256 (same
  posture as the primary). **TODO:** narrow `PG_ALLOWED_CIDRS` to known API
  egress ranges and/or put replicas behind Altare private networking.
- `PG_SSL=off` matches the primary; all replication and client traffic is
  scram-auth but unencrypted in transit.
- Replication credentials live only in each node's `.env` on the server —
  never commit them. The `POSTGRES_READ_URL*` URLs embed the app database
  password, so keep them in Vercel/Altare env vars only.
- Replicas hold a full copy of all data — they are production-sensitive.
