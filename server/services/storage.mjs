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

const BUCKET_SPECS = [
  { name: 'avatars', public: true, maxMB: 25 },
  { name: 'banners', public: true, maxMB: 25 },
  { name: 'chat-images', public: false, maxMB: 50 },
  { name: 'chat-videos', public: false, maxMB: 50 },
  { name: 'chat-voice', public: false, maxMB: 45 },
];

let bucketsReady = null;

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

function encodeKey(key) {
  return String(key).split('/').map(encodeURIComponent).join('/');
}

export function bucketObjectUrl(bucket, key) {
  const cfg = bucketConfig();
  if (!cfg) return null;
  return `${cfg.base}/b/${bucket}/${encodeKey(key)}`;
}

function presign(method, bucket, key, expiresInSeconds) {
  const cfg = bucketConfig();
  if (!cfg) return null;
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const payload = `${method} /b/${bucket}/${key} ${exp}`;
  const sig = createHmac('sha256', cfg.token).update(payload).digest('hex');
  return `${cfg.base}/b/${bucket}/${encodeKey(key)}?sig=${sig}&exp=${exp}`;
}

export function bucketPresignUpload(bucket, key, expiresInSeconds = 900) {
  return presign('PUT', bucket, key, expiresInSeconds);
}

export function bucketPresignDownload(bucket, key, expiresInSeconds = 3600) {
  return presign('GET', bucket, key, expiresInSeconds);
}
