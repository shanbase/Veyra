// End-to-end test for the self-hosted bucket API (veyra-postgres BUCKET_PORT).
// Exercises every route: healthz, bucket CRUD, object put/get/list/delete,
// public vs private auth, x-owner metadata, per-bucket size limits, path
// traversal rejection, and HMAC presigned URLs.
//
// Usage:
//   node scripts/test-buckets.mjs [baseUrl]
//   BUCKET_API_URL=http://host:26456 BUCKET_TOKEN=<token> node scripts/test-buckets.mjs
//
// BUCKET_TOKEN comes from the server's .pg-credentials (generated on first
// boot when BUCKET_TOKEN is unset in the server .env). Without it only the
// unauthenticated surface is tested.
import crypto from 'node:crypto';

const base = (process.argv[2] || process.env.BUCKET_API_URL || 'http://sg-sgp06.altare.global:26456').replace(/\/$/, '');
const token = process.env.BUCKET_TOKEN || '';

let failures = 0;
const ok = (name, detail) => console.log(`  ${name.padEnd(24)} OK   ${detail}`);
const fail = (name, detail) => { failures++; console.log(`  ${name.padEnd(24)} FAIL ${detail}`); };

async function call(method, path, { body, headers = {}, raw = false } = {}) {
  // The Altare edge proxy flaps intermittently — retry transient connect
  // failures a few times before giving up.
  let res;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      res = await fetch(`${base}${path}`, {
        method, headers, body, redirect: 'manual',
        signal: AbortSignal.timeout(4000),
      });
      break;
    } catch (err) {
      if (attempt === 19) throw err;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(buf.toString('utf8')); } catch { /* binary */ }
  return { status: res.status, headers: res.headers, json, buf };
}
const authed = (extra = {}) => ({
  'authorization': `Bearer ${token}`,
  ...extra,
});
const sign = (method, bucket, key, exp) =>
  crypto.createHmac('sha256', token).update(`${method} /b/${bucket}/${key} ${exp}`).digest('hex');
const presign = (method, bucket, key, ttlSec = 300) => {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  return `sig=${sign(method, bucket, key, exp)}&exp=${exp}`;
};

const PRIV = 'veyra-test-priv';
const PUB = 'veyra-test-pub';
const payload = Buffer.from('veyra bucket api test payload ✓');

async function main() {
console.log(`Bucket API ${base}`);
console.log(token ? 'auth: BUCKET_TOKEN set' : 'auth: BUCKET_TOKEN NOT set — authed tests will skip\n');

// ── 1. Health ────────────────────────────────────────────────────────────────
{
  const r = await call('GET', '/healthz');
  r.status === 200 && r.json?.status === 'ok'
    ? ok('healthz', `buckets=${r.json.buckets} objects=${r.json.objects}`)
    : fail('healthz', `status=${r.status} ${r.buf.toString().slice(0, 120)}`);
}

// ── 2. Unauthenticated surface ───────────────────────────────────────────────
{
  const r = await call('GET', '/buckets');
  r.status === 401 ? ok('list buckets anon → 401', '') : fail('list buckets anon', `status=${r.status}`);
}
{
  const r = await call('PUT', `/b/${PRIV}/anon.txt`, { body: 'x' });
  r.status === 401 ? ok('put object anon → 401', '') : fail('put object anon', `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PRIV}/anon.txt`);
  (r.status === 401 || r.status === 404) ? ok('get missing/anon → denied', `status=${r.status}`) : fail('get anon', `status=${r.status}`);
}

if (!token) {
  console.log('\nSet BUCKET_TOKEN to run the authenticated suite.');
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nUnauthenticated checks done.');
  process.exit(failures ? 1 : 0);
}

// ── 3. Bucket CRUD ───────────────────────────────────────────────────────────
{
  const r = await call('PUT', '/buckets', { method: 'PUT', headers: { ...authed(), 'content-type': 'application/json' }, body: JSON.stringify({ name: PRIV, public: false }) });
  r.status === 200 ? ok('create private bucket', '') : fail('create private bucket', `status=${r.status} ${r.buf.toString().slice(0, 120)}`);
}
{
  const r = await call('PUT', '/buckets', { method: 'PUT', headers: { ...authed(), 'content-type': 'application/json' }, body: JSON.stringify({ name: PUB, public: true, maxMB: 1 }) });
  r.status === 200 ? ok('create public bucket (maxMB=1)', '') : fail('create public bucket', `status=${r.status} ${r.buf.toString().slice(0, 120)}`);
}
{
  const r = await call('GET', '/buckets', { headers: authed() });
  const names = (r.json?.buckets || []).map((b) => b.name);
  r.status === 200 && names.includes(PRIV) && names.includes(PUB)
    ? ok('list buckets', `${r.json.buckets.length} buckets`)
    : fail('list buckets', `status=${r.status}`);
}

// ── 4. Private object: auth, owner, round-trip ───────────────────────────────
const key = 'users/test-user/avatar.png';
{
  const r = await call('PUT', `/b/${PRIV}/${key}`, {
    method: 'PUT',
    headers: authed({ 'content-type': 'image/png', 'x-owner': 'test-user' }),
    body: payload,
  });
  r.status === 200 && r.json?.size === payload.length
    ? ok('put private object', `${r.json.size}B`)
    : fail('put private object', `status=${r.status} ${r.buf.toString().slice(0, 120)}`);
}
{
  const r = await call('GET', `/b/${PRIV}/${key}`);
  r.status === 401 ? ok('get private anon → 401', '') : fail('get private anon', `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PRIV}/${key}?token=${encodeURIComponent(token)}`);
  r.status === 200 && r.buf.equals(payload) && r.headers.get('content-type') === 'image/png'
    ? ok('get private ?token', 'bytes match')
    : fail('get private ?token', `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PRIV}/${key}`, { headers: authed() });
  r.status === 200 && r.buf.equals(payload) ? ok('get private bearer', 'bytes match') : fail('get private bearer', `status=${r.status}`);
}
{
  const r = await call('HEAD', `/b/${PRIV}/${key}`, { headers: authed() });
  r.status === 200 && r.headers.get('content-length') === String(payload.length)
    ? ok('head private object', '') : fail('head private object', `status=${r.status}`);
}

// ── 5. Presigned URLs ────────────────────────────────────────────────────────
{
  const qs = presign('GET', PRIV, key);
  const r = await call('GET', `/b/${PRIV}/${key}?${qs}`);
  r.status === 200 && r.buf.equals(payload) ? ok('presigned GET', 'no token needed') : fail('presigned GET', `status=${r.status}`);
}
{
  const exp = Math.floor(Date.now() / 1000) - 60;
  const sig = sign('GET', PRIV, key, exp);
  const r = await call('GET', `/b/${PRIV}/${key}?sig=${sig}&exp=${exp}`);
  r.status === 401 ? ok('expired presign → 401', '') : fail('expired presign', `status=${r.status}`);
}
{
  const qs = presign('GET', PRIV, 'users/test-user/other.png');
  const r = await call('GET', `/b/${PRIV}/${key}?${qs}`);
  r.status === 401 ? ok('wrong-key presign → 401', '') : fail('wrong-key presign', `status=${r.status}`);
}
{
  const putKey = 'presigned/upload.bin';
  const qs = presign('PUT', PRIV, putKey);
  const r = await call('PUT', `/b/${PRIV}/${putKey}?${qs}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: payload });
  r.status === 200 ? ok('presigned PUT', 'uploaded without token') : fail('presigned PUT', `status=${r.status}`);
  await call('DELETE', `/b/${PRIV}/${putKey}`, { method: 'DELETE', headers: authed() });
}

// ── 6. Public bucket: open read, owner in listing ────────────────────────────
const pubKey = 'banner/site.png';
{
  const r = await call('PUT', `/b/${PUB}/${pubKey}`, { method: 'PUT', headers: authed({ 'content-type': 'image/png', 'x-owner': 'admin' }), body: payload });
  r.status === 200 ? ok('put public object', '') : fail('put public object', `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PUB}/${pubKey}`);
  r.status === 200 && r.buf.equals(payload) ? ok('get public anon', 'bytes match') : fail('get public anon', `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PUB}?prefix=banner/`);
  const obj = r.json?.objects?.find((o) => o.key === pubKey);
  r.status === 200 && obj && obj.owner === 'admin' && Number(obj.size) === payload.length
    ? ok('list public +prefix', `owner=${obj.owner} size=${obj.size}`)
    : fail('list public +prefix', `status=${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
}
{
  const r = await call('GET', `/b/${PRIV}`);
  r.status === 401 ? ok('list private anon → 401', '') : fail('list private anon', `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PRIV}`, { headers: authed() });
  const keys = (r.json?.objects || []).map((o) => o.key);
  r.status === 200 && keys.includes(key) ? ok('list private authed', `${keys.length} keys`) : fail('list private authed', `status=${r.status}`);
}

// ── 7. Size limit (public bucket capped at 1MB) ─────────────────────────────
{
  const big = Buffer.alloc(1024 * 1024 + 1, 1);
  const r = await call('PUT', `/b/${PUB}/too-big.bin`, { method: 'PUT', headers: authed(), body: big });
  r.status === 413 ? ok('oversize → 413', 'per-bucket maxMB enforced') : fail('oversize', `status=${r.status}`);
}

// ── 8. Path traversal / invalid keys ─────────────────────────────────────────
{
  const r = await call('PUT', `/b/${PRIV}/..%2F..%2Fevil.txt`, { method: 'PUT', headers: authed(), body: 'x' });
  r.status === 400 ? ok('traversal key → 400', '') : fail('traversal key', `status=${r.status}`);
}
{
  const r = await call('PUT', '/b/INVALID_BUCKET!!/x.txt', { method: 'PUT', headers: authed(), body: 'x' });
  r.status === 400 ? ok('invalid bucket name → 400', '') : fail('invalid bucket name', `status=${r.status}`);
}

// ── 9. Delete object + bucket cleanup ────────────────────────────────────────
{
  const r = await call('DELETE', `/b/${PRIV}/${key}`, { method: 'DELETE', headers: authed() });
  r.status === 200 ? ok('delete object', '') : fail('delete object', `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PRIV}/${key}`, { headers: authed() });
  r.status === 404 ? ok('get after delete → 404', '') : fail('get after delete', `status=${r.status}`);
}
for (const b of [PUB, PRIV]) {
  const r = await call('DELETE', `/buckets/${b}`, { method: 'DELETE', headers: authed() });
  r.status === 200 ? ok(`delete bucket ${b}`, '') : fail(`delete bucket ${b}`, `status=${r.status}`);
}
{
  const r = await call('GET', `/b/${PUB}/${pubKey}`);
  r.status === 404 ? ok('bucket gone → 404', '') : fail('bucket gone', `status=${r.status}`);
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nALL BUCKET CHECKS PASSED');
process.exit(failures ? 1 : 0);
}
main();
