// One-time migration: Supabase Storage -> self-hosted bucket API.
//
// Copies every object from the five logical buckets (avatars, banners,
// chat-images, chat-videos, chat-voice) preserving bucket name + key, then
// rewrites profiles.avatar_url / banner_url to the new /b/<bucket>/<key>
// URLs. Chat media needs NO row updates — stored URLs are only parsed for
// bucket/path and re-signed by /api/storage/chat-read at read time.
//
// Usage:
//   node scripts/migrate-supabase-to-buckets.mjs --dry-run   # counts only
//   node scripts/migrate-supabase-to-buckets.mjs             # copy + rewrite
//   node scripts/migrate-supabase-to-buckets.mjs --skip-db   # copy only
//   node scripts/migrate-supabase-to-buckets.mjs --force     # re-copy existing
//
// Env (.env.local): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//   BUCKET_API_URL, BUCKET_TOKEN, POSTGRES_HOST/PORT/USER/PASSWORD/DATABASE
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: ['.env.local', '.env'] });

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const SKIP_DB = args.has('--skip-db');
const DB_ONLY = args.has('--db-only');
const FORCE = args.has('--force');

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const BUCKET_BASE = String(process.env.BUCKET_API_URL || '').replace(/\/+$/, '');
const BUCKET_TOKEN = process.env.BUCKET_TOKEN || '';

const BUCKETS = ['avatars', 'banners', 'chat-images', 'chat-videos', 'chat-voice'];
const CONCURRENCY = 8;

let failures = 0;
const log = {
  ok: (m) => console.log(`  OK   ${m}`),
  fail: (name, detail) => { failures++; console.log(`  FAIL ${name} — ${detail}`); },
  info: (m) => console.log(`      ${m}`),
};

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set in .env.local');
  process.exit(1);
}
if (!DRY_RUN && (!BUCKET_BASE || !BUCKET_TOKEN)) {
  console.error('BUCKET_API_URL / BUCKET_TOKEN not set in .env.local');
  process.exit(1);
}

// ── Supabase Storage list/download ────────────────────────────────────────────

async function sbFetch(path, init = {}, retries = 5) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${SUPABASE_URL}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${SERVICE_KEY}`,
          apikey: SERVICE_KEY,
          ...(init.headers || {}),
        },
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(`supabase ${path} -> HTTP ${res.status}`);
      return res;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  throw lastErr;
}

// POST /storage/v1/object/list/<bucket> — returns files + folder placeholders.
async function listPrefix(bucket, prefix) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await sbFetch(`/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    const page = await res.json();
    if (!Array.isArray(page) || !page.length) break;
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

// Recursively collect {key, size, mimetype} for every file in a bucket.
async function collectObjects(bucket) {
  const objects = [];
  async function walk(prefix) {
    for (const item of await listPrefix(bucket, prefix)) {
      const name = String(item.name || '');
      if (!name) continue;
      const key = prefix ? `${prefix}/${name}` : name;
      if (item.id === null || item.id === undefined) {
        await walk(key); // folder placeholder
      } else {
        objects.push({
          key,
          size: Number(item.metadata?.size) || 0,
          mimetype: item.metadata?.mimetype || 'application/octet-stream',
        });
      }
    }
  }
  await walk('');
  return objects;
}

async function downloadObject(bucket, key) {
  const res = await sbFetch(`/storage/v1/object/authenticated/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`);
  return Buffer.from(await res.arrayBuffer());
}

// ── Bucket API ────────────────────────────────────────────────────────────────

const encKey = (key) => key.split('/').map(encodeURIComponent).join('/');

async function bucketExists(bucket, key) {
  try {
    const res = await fetch(`${BUCKET_BASE}/b/${bucket}/${encKey(key)}`, {
      method: 'HEAD',
      headers: { authorization: `Bearer ${BUCKET_TOKEN}` },
      signal: AbortSignal.timeout(8000),
    });
    return res.status === 200;
  } catch {
    return false; // unreachable — treat as missing, upload will surface the error
  }
}

async function uploadObject(bucket, key, body, mimetype) {
  const owner = key.split('/')[0] || null; // keys are <userId>/<scope>/... — first segment is the uploader
  let lastErr;
  for (let i = 0; i < 8; i++) {
    try {
      const res = await fetch(`${BUCKET_BASE}/b/${bucket}/${encKey(key)}`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${BUCKET_TOKEN}`,
          'content-type': mimetype,
          ...(owner ? { 'x-owner': owner } : {}),
        },
        body,
        signal: AbortSignal.timeout(120000),
      });
      if (res.ok) return;
      lastErr = new Error(`bucket PUT -> HTTP ${res.status}`);
      if (res.status < 500) throw lastErr; // 4xx won't fix itself
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

// ── profiles URL rewrite ─────────────────────────────────────────────────────

// Stored Supabase URL -> new canonical bucket URL. Returns null when the URL
// isn't a recognizable storage object URL for one of our buckets.
function rewriteUrl(url, bucketBase) {
  if (typeof url !== 'string' || !url) return null;
  const m = url.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?]+)\/(.+?)(?:\?|$)/);
  if (!m || !BUCKETS.includes(decodeURIComponent(m[1]))) return null;
  const bucket = decodeURIComponent(m[1]);
  const key = decodeURIComponent(m[2]);
  return `${bucketBase}/b/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

async function rewriteProfileUrls() {
  const host = process.env.POSTGRES_HOST;
  const user = process.env.POSTGRES_USER;
  if (!host || !user) {
    log.info('POSTGRES_* not set — skipping avatar/banner URL rewrite');
    return;
  }
  const client = new pg.Client({
    host, port: Number(process.env.POSTGRES_PORT || 5432), user,
    password: process.env.POSTGRES_PASSWORD, database: process.env.POSTGRES_DATABASE || 'postgres',
    ssl: false, connectionTimeoutMillis: 10000,
  });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT id, avatar_url, banner_url FROM profiles
       WHERE avatar_url LIKE '%/storage/v1/object/%' OR banner_url LIKE '%/storage/v1/object/%'`,
    );
    log.info(`profiles with storage URLs: ${rows.length}`);
    let updated = 0;
    for (const row of rows) {
      const avatar = rewriteUrl(row.avatar_url, BUCKET_BASE);
      const banner = rewriteUrl(row.banner_url, BUCKET_BASE);
      if (!avatar && !banner) continue;
      if (DRY_RUN) {
        log.info(`  would update ${row.id}: avatar=${Boolean(avatar)} banner=${Boolean(banner)}`);
        updated++;
        continue;
      }
      await client.query('UPDATE profiles SET avatar_url = $2, banner_url = $3 WHERE id = $1', [
        row.id,
        avatar ?? row.avatar_url,
        banner ?? row.banner_url,
      ]);
      updated++;
    }
    log.ok(`profile URLs rewritten: ${updated}`);
  } finally {
    await client.end();
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────

console.log(`Supabase -> bucket migration${DRY_RUN ? ' (DRY RUN)' : ''}`);
console.log(`  source: ${SUPABASE_URL}`);
console.log(`  target: ${BUCKET_BASE || '(not set)'}\n`);

const summary = {};
for (const bucket of (DB_ONLY ? [] : BUCKETS)) {
  console.log(`${bucket}:`);
  let objects;
  try {
    objects = await collectObjects(bucket);
  } catch (err) {
    log.fail('list', `${bucket}: ${err.message}`);
    continue;
  }
  log.info(`${objects.length} objects, ${objects.reduce((a, o) => a + o.size, 0)} bytes`);
  summary[bucket] = { total: objects.length, copied: 0, skipped: 0, failed: 0 };
  if (DRY_RUN) continue;

  // Simple worker pool over the object list.
  let idx = 0;
  async function worker() {
    while (idx < objects.length) {
      const obj = objects[idx++];
      try {
        if (!FORCE && await bucketExists(bucket, obj.key)) {
          summary[bucket].skipped++;
          continue;
        }
        const body = await downloadObject(bucket, obj.key);
        await uploadObject(bucket, obj.key, body, obj.mimetype);
        summary[bucket].copied++;
        if (summary[bucket].copied % 25 === 0) {
          log.info(`${bucket}: ${summary[bucket].copied}/${objects.length} copied`);
        }
      } catch (err) {
        summary[bucket].failed++;
        log.fail(`${bucket}/${obj.key}`, err.message);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const s = summary[bucket];
  log.ok(`${bucket}: ${s.copied} copied, ${s.skipped} already present, ${s.failed} failed`);
}

console.log('');
if (!SKIP_DB) {
  console.log('Rewriting profile avatar/banner URLs...');
  try {
    await rewriteProfileUrls();
  } catch (err) {
    log.fail('profile url rewrite', err.message);
  }
}

console.log('');
if (DRY_RUN) {
  console.log('Dry run complete — re-run without --dry-run to copy.');
} else {
  const copied = Object.values(summary).reduce((a, s) => a + s.copied, 0);
  const failed = Object.values(summary).reduce((a, s) => a + s.failed, 0);
  console.log(`Done: ${copied} objects copied, ${failed} failed.`);
  if (failed) process.exit(1);
}
