// File-storage provider.
//
// Primary: the self-hosted bucket API (github.com/shanbase/postgresql —
// veyra-postgres). Object bytes live as files on that server's disk; Postgres
// keeps only the index. This module talks to it over HTTP:
//
//   BUCKET_API_URL — base URL of the bucket API, e.g. http://<host>:<port>
//                    or https://<app>.go.altare.global
//   BUCKET_TOKEN   — the API's bearer token (same value as BUCKET_TOKEN in
//                    the postgresql repo's .env / .pg-credentials)
//
// Browsers never see BUCKET_TOKEN: uploads/downloads use short-lived HMAC
// presigned URLs (?sig=&exp=) that this module mints with the token. The
// bucket API verifies them — see lib/buckets.mjs in that repo.
//
// Fallback: when BUCKET_API_URL/BUCKET_TOKEN are unset, Supabase Storage is
// used exactly as before (Supabase is still required for Realtime/presence
// either way — this only governs object storage).
import { createHmac } from 'node:crypto';

export function bucketStorageEnabled() {
  return Boolean(bucketConfig());
}

export function bucketConfig() {
  const base = String(process.env.BUCKET_API_URL || '').trim().replace(/\/+$/, '');
  const token = String(process.env.BUCKET_TOKEN || '').trim();
  if (!base || !token) return null;
  return { base, token };
}

// Logical bucket -> creation spec. maxMB mirrors the per-bucket caps enforced
// by /api/storage/* routes (avatars/banners 25 MB, chat media 45-50 MB) and
// is also enforced server-side by the bucket API itself.
const BUCKET_SPECS = [
  { name: 'avatars', public: true, maxMB: 25 },
  { name: 'banners', public: true, maxMB: 25 },
  { name: 'chat-images', public: false, maxMB: 50 },
  { name: 'chat-videos', public: false, maxMB: 50 },
  { name: 'chat-voice', public: false, maxMB: 45 },
];

let bucketsReady = null;

// PUT one bucket spec, retrying once on network errors or 5xx. Altare-hosted
// bucket APIs cold-start and occasionally drop requests, so a single failure
// must not take down every upload in the process.
async function ensureBucketSpec(cfg, spec) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${cfg.base}/buckets`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.token}`,
        },
        body: JSON.stringify(spec),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok || (res.status >= 400 && res.status < 500)) return;
      lastError = new Error(`bucket setup failed for ${spec.name}: HTTP ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw lastError || new Error(`bucket setup failed for ${spec.name}`);
}

// Idempotently create/update the five logical buckets on the bucket API.
// Runs once per process; failures are retried on the next call. Never
// rejects — callers presign URLs offline, so a transient bucket-API outage
// degrades to a possibly-missing bucket rather than a 503 for every upload.
export async function bucketEnsureBuckets() {
  const cfg = bucketConfig();
  if (!cfg) return false;
  if (!bucketsReady) {
    bucketsReady = Promise.all(BUCKET_SPECS.map((spec) => ensureBucketSpec(cfg, spec)))
      .then(() => true)
      .catch((error) => {
        console.error('Bucket setup failed:', error);
        bucketsReady = null;
        return false;
      });
  }
  return bucketsReady;
}

// URL path for a key: each segment is percent-encoded, '/' separators kept.
function encodeKey(key) {
  return String(key).split('/').map(encodeURIComponent).join('/');
}

// Canonical stored URL for an object — what goes into messages/profiles.
// For public buckets (avatars, banners) this URL serves the file directly;
// for private chat buckets it is only a stable identifier — /api/storage/
// chat-read swaps in a presigned GET.
export function bucketObjectUrl(bucket, key) {
  const cfg = bucketConfig();
  if (!cfg) return null;
  return `${cfg.base}/b/${bucket}/${encodeKey(key)}`;
}

// HMAC presigned URL for a single method+bucket+key. The bucket API computes
// the same signature — keep the payload format in sync with signedUrlOk()
// in lib/buckets.mjs of the postgresql repo.
function presign(method, bucket, key, expiresInSeconds) {
  const cfg = bucketConfig();
  if (!cfg) return null;
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const payload = `${method} /b/${bucket}/${key} ${exp}`;
  const sig = createHmac('sha256', cfg.token).update(payload).digest('hex');
  return `${cfg.base}/b/${bucket}/${encodeKey(key)}?sig=${sig}&exp=${exp}`;
}

// Presigned PUT for direct browser uploads.
export function bucketPresignUpload(bucket, key, expiresInSeconds = 900) {
  return presign('PUT', bucket, key, expiresInSeconds);
}

// Presigned GET for authorized viewers (chat-read membership checks run
// before this is called).
export function bucketPresignDownload(bucket, key, expiresInSeconds = 3600) {
  return presign('GET', bucket, key, expiresInSeconds);
}
