# File storage providers

Veyra stores avatars, banners, and chat media (images, videos, voice notes,
files) in object storage. Two providers are supported:

- **Self-hosted bucket API** (preferred) — set `BUCKET_API_URL` + `BUCKET_TOKEN`.
- **Supabase Storage** (fallback) — used when the bucket env vars are unset.

Supabase is **always** still required for Realtime broadcasts and presence;
this switch only moves object storage. Existing objects are never moved
automatically.

## Self-hosted bucket API

The bucket API lives in the [`shanbase/postgresql`](https://github.com/shanbase/postgresql)
repo (`veyra-postgres`). It is a single Node.js process that supervises an
embedded PostgreSQL **and** serves an S3-lite object API on a second port:

- Object **bytes** are plain files under `BUCKET_DIR` (`<bucket>/<key>`).
- Postgres (database `veyra`, role `veyra_buckets`) keeps only the index:
  path, content-type, size, owner, timestamps — so `pg_dump` stays small.
- Buckets are created/updated automatically by the API on first use
  (`avatars`/`banners` public, `chat-*` private, per-bucket size caps).

### Setup on Altare

1. Deploy the `postgresql` repo as a Node.js server/app. Startup command:

   ```sh
   git clone https://github.com/shanbase/postgresql.git /home/veyra/postgres && cd /home/veyra/postgres && npm install && npm start
   ```

   (Adjust the path to wherever your server keeps app files.)

2. In its `.env`, set `BUCKET_PORT` to the server's **extra port** (the main
   port is PostgreSQL itself). Optionally set `BUCKET_TOKEN`,
   `BUCKET_DATABASE`, `BUCKET_DB_USER`, `BUCKET_DB_PASSWORD`, `BUCKET_DIR`,
   `BUCKET_MAX_BYTES` — anything left empty is generated and saved to
   `.pg-credentials` on first boot.

3. Point Veyra at it:

   ```
   BUCKET_API_URL=http://<server-address>:<bucket-port>
   BUCKET_TOKEN=<same token as the postgresql repo's BUCKET_TOKEN>
   ```

   Use `https://` when the API sits behind an Altare HTTPS address; plain
   `http://host:port` works for private-network or trusted links.

### How it works at runtime

- `/api/storage/profile-upload` and `/api/storage/chat-upload` return
  `{ mode: 'bucket', uploadUrl, publicUrl, contentType }`. `uploadUrl` is a
  short-lived **HMAC presigned PUT** (`?sig=&exp=`, ~15 min) — browsers upload
  directly to the bucket API; `BUCKET_TOKEN` never leaves the server.
- `publicUrl` for avatars/banners is the canonical object URL
  (`<BUCKET_API_URL>/b/<bucket>/<key>`), served directly because those
  buckets are public.
- For chat buckets the stored `publicUrl` is a canonical identifier;
  `/api/storage/chat-read` enforces the same conversation-membership checks
  as Supabase mode and returns presigned GETs (cached in Redis for 50 of the
  60-minute lifetime).
- The API enforces the same per-bucket caps as the routes
  (`avatars`/`banners` 25 MB, `chat-images`/`chat-videos` 50 MB,
  `chat-voice` 45 MB), and path-traversal-safe keys.

## Supabase Storage fallback

When `BUCKET_API_URL`/`BUCKET_TOKEN` are unset, the previous Supabase Storage
flow is used unchanged (signed upload URLs, public avatar/banner URLs,
signed chat-read URLs). Supabase buckets/limits are managed in the Supabase
console as before.

## Migrating existing media

Objects stored under Supabase Storage keep their canonical URLs in the
database; the client signs chat media through `/api/storage/chat-read`
regardless of provider, so old Supabase URLs keep working while the Supabase
project exists. To move bytes onto the bucket API, copy each object with
`PUT /b/<bucket>/<key>` (token auth) and rewrite the stored URLs — the URL
shape differs per provider (`/storage/v1/object/...` vs `/b/<bucket>/<key>`),
so a rewrite script is required; there is no automatic migration.
