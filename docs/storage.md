# File storage providers

Veyra stores avatars, banners, and chat media (images, videos, voice
notes, music, generic files) in object storage. Two providers are
supported, selected purely by env (`server/services/storage.mjs`):

- **Self-hosted bucket API** (preferred) — set `BUCKET_API_URL` + `BUCKET_TOKEN`.
- **Supabase Storage** (fallback) — used when the bucket env vars are unset.

Supabase is **always** still required for Realtime broadcasts and presence;
this switch only moves object bytes. Objects are never moved automatically
between providers — existing canonical URLs keep resolving through the
provider that owns them (see media URL recognition below), so mixed
deployments during a migration keep working.

## Buckets

| Bucket | Visibility | Used for |
| --- | --- | --- |
| `avatars` | public | Profile avatars (fixed path `${userId}/avatar`) |
| `banners` | public | Profile banners incl. MP4/WebM (`${userId}/banner`) |
| `chat-images` | private | Chat images/GIFs |
| `chat-videos` | private | Chat videos |
| `chat-voice` | private | Voice messages, music, generic files |

Profile types are restricted server-side (JPEG/GIF avatars; banners also
MP4/WebM). Client-side, uploads are capped at 25 MB
(`src/lib/media/uploadLimits.ts`) and images are compressed before upload
(≤1920px, AVIF/WebP when meaningfully smaller); server chat-upload limits
are per-bucket (`CHAT_UPLOAD_LIMITS` in `server/core/app.mjs`, e.g.
chat-images 50 MB) with a 512-char path cap.

## Upload flow

1. Client calls `POST /api/storage/chat-upload` (or `profile-upload`) with
   bucket + path. The server validates bucket, path shape (must start with
   the caller's user id, no empty/dot segments), and size, then returns
   either a Supabase signed upload URL or a bucket presigned PUT URL.
2. Client uploads bytes directly to storage (never through the API).
3. The canonical (unsigned) storage URL is stored in the message row.
   **Signed URLs are never persisted** — signing is best-effort at render
   time and must never block sending; sends are appear-first with
   optimistic previews.

Bucket API internals (the `shanbase/postgresql` repo): object bytes are
plain files under `BUCKET_DIR/<bucket>/<key>`; Postgres keeps only the
index (path, content type, size, owner), so dumps stay small. Buckets are
auto-created on first use with per-bucket visibility/size caps. Downloads
are HMAC-presigned URLs equivalent to Supabase signed URLs.

Stored media URLs (e.g. `profiles.avatar_url`, `banner_url`) keep whatever
`BUCKET_API_URL` host was configured at upload time. Because bucket hosts
can be ephemeral (Altare quick tunnels rotate on restart), every `/api`
JSON response passes through a rewrite in `server/core/app.mjs` that
re-points any `/b/<bucket>/<key>` URL onto the current `BUCKET_API_URL`.
The presign HMAC covers method+path+exp only — the host is not signed —
so existing `?sig=&exp=` queries survive the rewrite.

## Read signing

`POST /api/storage/chat-read` batch-signs reads (≤50 items, or a single
`{bucket, path}`): for non-public buckets it verifies the path shape
(3–8 segments; segment 2 is the scope — `global`, `announcements`, or a
conversation id) and conversation membership (public scopes are exempt).
Signed URLs live 3600s; responses carry `Cache-Control: private,
max-age=300`. The client (`src/lib/media/mediaUrl.ts`) recognizes both
Supabase `/storage/v1/object/...` URLs and bucket `/b/<bucket>/<key>`
URLs, caches signed URLs (~6h horizon, 60s early-expiry margin, 500-entry
cap with in-flight coalescing), and batch-prefetches a whole message page
in one request.

## Media references in `image_url`

Message media is stored as a JSON array (legacy plain strings still work)
of typed references:

| Form | Meaning |
| --- | --- |
| plain URL | image |
| `video:<url>` | video |
| `audio:<url>:<durationMs+peaks>` | voice message |
| `music:<base64url JSON {url,name,size}>` | music attachment |
| `file:<base64url JSON {url,name,size,mime}>` | generic file |
| `sticker:<base64url JSON>` | server sticker reference |
| `expired:<placeholder>` | purged by maintenance |

The server validates these prefixes on write
(`messageImageUrlAllowed` in `server/api/data/validation.mjs`); adding a
new kind requires updates there, in `mediaUrl.ts` encode/decode +
re-signing, and in the chat renderers.

## Retention purge

`POST /api/maintenance/purge-expired-attachments` (cron secret
`PURGE_CRON_SECRET` via `x-cron-secret`, or a signed-in `super_admin`)
runs `purgeExpiredAttachments()` (`server/maintenance/maintenance.mjs`):
non-admin attachments older than `ATTACHMENT_RETENTION_DAYS` are deleted
from storage and their references rewritten to `expired:…`. **Purging is
disabled by default** — unset/0 retention keeps attachments indefinitely.
Anything you tell users about retention must match the deployed env value.
