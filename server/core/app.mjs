import express from 'express';
import compression from 'compression';
import { waitUntil } from '@vercel/functions';
import { createHash } from 'node:crypto';
import { pool, isPostgres, regionStore, regionForCountry, autoMaintenanceState, startDbHealthMonitor } from './db.mjs';
import { queryData } from '../api/data.mjs';
import { callRpc } from '../api/rpc.mjs';
import { sendTestNotification, deliverPushNotification } from '../services/notifications.mjs';
import { purgeExpiredAttachments, cleanupExpiredAuthArtifacts } from '../maintenance/maintenance.mjs';
import { authenticateRequest, registerAuthRoutes } from '../api/auth.mjs';
import { requestSessionToken, hashToken } from '../api/auth/shared.mjs';
import { changesFromRpc, changeFromDataRequest, mariaDbRealtimeTopic, mariaDbConversationTopic, publishMariaDbChanges } from '../realtime/realtime.mjs';
import { getSupabaseAdmin } from '../services/supabase-admin.mjs';
import { invalidateReadCache, consumeRateLimit, redisGetJson, redisSetJson, ezmsgStats, warmRedis, cachedRead } from '../services/redis.mjs';
import { assertEncryptionConfig, encryptionEnabled, encryptField, decryptField } from '../services/encryption.mjs';
import { bucketStorageEnabled, bucketEnsureBuckets, bucketObjectUrl, bucketPresignUpload, bucketPresignDownload } from '../services/storage.mjs';
import { issueWsTicket } from '../realtime/ws-ticket.mjs';
import { getLinkPreview } from '../services/linkPreview.mjs';
import { assertQueuesConfig } from '../services/queues.mjs';

const MAX_PROFILE_IMAGE_BYTES = 25 * 1024 * 1024;

// Realtime broadcasts are invalidation hints, not part of the write result —
// clients refetch authoritative rows and resync on reconnect. Responding
// first (and letting Vercel's waitUntil keep the publish alive) keeps broadcast
// latency (recipient lookups + Supabase HTTP) off every write response.
function publishAfterResponse(changes, actorId) {
  const pending = Promise.resolve()
    .then(() => publishMariaDbChanges(changes, actorId))
    .catch((error) => console.warn('Realtime publish failed:', error instanceof Error ? error.message : 'unknown error'));
  try {
    waitUntil(pending);
  } catch {
    // No serverless context (self-hosted Node): the detached promise still
    // runs to completion in-process.
  }
}

// Maintenance mode: env MAINTENANCE_MODE=true forces it on, =false forces it
// off; otherwise a Redis flag (veyra:v1:maintenance = 1) toggles it at runtime
// without a redeploy. Redis is best-effort — unreachable means "off".
const MAINTENANCE_REDIS_KEY = 'veyra:v1:maintenance';
// Resolves to { active, reason }. Automatic maintenance (primary PostgreSQL
// outage detected by the db.mjs health monitor) takes precedence over every
// other source, including MAINTENANCE_MODE=false — the site cannot serve
// traffic without its database, so the env flag cannot force it back on.
async function maintenanceState() {
  const auto = autoMaintenanceState();
  if (auto) return auto;
  const env = String(process.env.MAINTENANCE_MODE || '').trim().toLowerCase();
  if (env === 'true' || env === '1' || env === 'yes') return { active: true, reason: null };
  if (env === 'false' || env === '0' || env === 'no') return { active: false, reason: null };
  try {
    const flag = await redisGetJson(MAINTENANCE_REDIS_KEY);
    const active = flag === 1 || flag === '1' || flag === true;
    return { active, reason: null };
  } catch {
    return { active: false, reason: null };
  }
}
const PROFILE_UPLOAD_TYPES = new Set(['image/jpeg', 'image/gif']);
// Banners additionally accept short muted video (clients enforce the 5s cap);
// avatars stay image-only.
const BANNER_UPLOAD_TYPES = new Set([...PROFILE_UPLOAD_TYPES, 'video/mp4', 'video/webm']);
const CHAT_UPLOAD_BUCKETS = new Set(['chat-images', 'chat-videos', 'chat-voice']);
// Per-bucket caps mirror the Supabase bucket file-size limits: images and
// videos get 50 MB, voice notes 45 MB. MAX_CHAT_UPLOAD_BYTES is a hard global
// ceiling regardless of bucket so a misconfigured map can never exceed it.
const CHAT_UPLOAD_LIMITS = {
  'chat-images': 50 * 1024 * 1024,
  'chat-videos': 50 * 1024 * 1024,
  'chat-voice': 45 * 1024 * 1024,
};
const MAX_CHAT_UPLOAD_BYTES = Math.max(...Object.values(CHAT_UPLOAD_LIMITS));

function chatUploadLimitLabel(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

// In-memory fixed-window fallback for rate limits when Redis is not
// configured, mirroring auth.mjs's allowRequest buckets.
const localRateBuckets = new Map();
function consumeLocalRateLimit(key, limit, windowMs) {
  const now = Date.now();
  if (localRateBuckets.size > 10000) {
    for (const [bucketKey, bucket] of localRateBuckets) {
      if (bucket.until <= now) localRateBuckets.delete(bucketKey);
    }
  }
  const bucket = localRateBuckets.get(key);
  if (!bucket || bucket.until <= now) {
    localRateBuckets.set(key, { count: 1, until: now + windowMs });
    return { allowed: true };
  }
  bucket.count++;
  return { allowed: bucket.count <= limit };
}

async function consumeRequestRateLimit(key, limit, windowMs) {
  const shared = await consumeRateLimit(key, limit, windowMs);
  if (shared) return shared;
  return consumeLocalRateLimit(key, limit, windowMs);
}

const INFRA_ERROR_CODES = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', 'EPIPE', 'PROTOCOL_CONNECTION_LOST', 'ECONNABORTED', 'DB_CIRCUIT_OPEN']);
function isInfraError(error) {
  return INFRA_ERROR_CODES.has(error?.code)
    || /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|pool|timeout|connect/i.test(String(error?.message || ''));
}

export function createApp() {
  const app = express();
  const missingDbConfig = isPostgres
    ? !process.env.POSTGRES_USER || !process.env.POSTGRES_DATABASE
    : !process.env.MARIADB_USER || !process.env.MARIADB_DATABASE;
  if (missingDbConfig) {
    throw new Error(isPostgres
      ? 'POSTGRES_USER and POSTGRES_DATABASE are required when USE_MARIADB=false.'
      : 'MARIADB_USER and MARIADB_DATABASE are required.');
  }
  assertEncryptionConfig();
  if (!encryptionEnabled()) {
    console.warn('MESSAGE_ENCRYPTION_KEY is not set; message content will be stored without database encryption.');
  }
  assertQueuesConfig();
  startDbHealthMonitor();
  warmRedis().catch(() => {});
  app.disable('x-powered-by');
  // Vercel/other reverse proxies append the real client IP to X-Forwarded-For;
  // trusting one hop makes req.ip (used by auth rate limits) the client IP.
  app.set('trust proxy', 1);
  app.use(compression());
  // Byte-upload fallback route needs a raw body — mounted before the 1mb JSON
  // parser so file payloads (up to the 25MB chat cap) aren't rejected/truncated.
  app.use('/api/storage/chat-upload-put', express.raw({ type: () => true, limit: '35mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    // Voice messages need the microphone; nothing else is required.
    res.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    // Broad-by-design CSP: the app talks to Supabase (realtime/storage),
    // GIPHY, hCaptcha, and the configured API origin, so connect/img/media
    // stay permissive while scripts and frames are locked down.
    res.set('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' https://js.hcaptcha.com https://*.hcaptcha.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss:",
      "frame-src https://*.hcaptcha.com",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join('; '));
    if (process.env.NODE_ENV === 'production' && String(process.env.APP_URL || '').startsWith('https://')) {
      res.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    }
    next();
  });
  // Geo routing for read replicas: Vercel injects x-vercel-ip-country on every
  // request; map it to 'sg'/'ams' so readPool() picks the nearest replica pair.
  // Requests without the header (Altare API, direct) keep the default pool.
  app.use((req, _res, next) => {
    const region = regionForCountry(req.headers['x-vercel-ip-country']);
    if (region) regionStore.enterWith(region);
    next();
  });
  app.use((req, _res, next) => {
    const requestUrl = new URL(req.url || '/', 'http://veyra.local');
    const apiPath = requestUrl.searchParams.get('apiPath') || requestUrl.searchParams.get('__api_path');
    if (apiPath) {
      requestUrl.searchParams.delete('apiPath');
      requestUrl.searchParams.delete('__api_path');
      req.url = `/api/${apiPath.replace(/^\/+/, '')}${requestUrl.search}`;
    }
    next();
  });
  registerAuthRoutes(app);
  app.get('/api/health', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ ok: true, database: 'connected' }); }
    catch { res.status(503).json({ ok: false, database: 'unavailable' }); }
  });
  // Visit beacon: the SPA shell is served as static files, so page loads never
  // reach this function — the client pings here once per session instead.
  // Always answers 204 (even on failure) since logging must never break the app.
  app.get('/api/visit', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`visit:${req.ip}`, 60, 60_000);
      if (limited && !limited.allowed) return res.status(429).end();
      // Attribute the visit when the browser carries a session token; anonymous
      // visitors still log by IP/UA.
      let userId = null;
      const token = requestSessionToken(req);
      if (token) {
        const [rows] = await pool.execute(
          'SELECT u.id FROM auth_sessions s JOIN auth_users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(3) LIMIT 1',
          [hashToken(token)],
        );
        userId = rows[0]?.id ?? null;
      }
      console.log(JSON.stringify({
        event: 'site_visit',
        userId,
        ip: req.ip,
        country: req.headers['x-vercel-ip-country'] || null,
        path: String(req.query.path || '/').slice(0, 200),
        referrer: String(req.headers.referer || req.headers.referrer || '').slice(0, 300),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
      }));
    } catch { /* logging is best-effort */ }
    res.status(204).end();
  });
  // Public release-metadata proxy. Clients (Android WebView, desktop, web)
  // cannot always fetch GitHub release downloads directly — redirects to asset
  // hosts break CORS — so the API fetches latest.json server-side and caches it.
  // Configurable so forks/renames don't need a code change; falls back to the
  // canonical repo's latest.json.
  // Release artifacts live in a dedicated PUBLIC repo — this one is private,
  // so its release download URLs 404 for unauthenticated clients. Try the
  // configured/canonical URL first, then the public releases mirror.
  const RELEASE_METADATA_URL = process.env.RELEASE_METADATA_URL
    || `https://github.com/${process.env.GITHUB_REPOSITORY || 'shanbase/Veyra'}/releases/latest/download/latest.json`;
  const RELEASE_METADATA_URLS = [...new Set([
    RELEASE_METADATA_URL,
    'https://github.com/shanbase/veyra-releases/releases/latest/download/latest.json',
  ])];
  let releaseCache = { at: 0, body: null };
  app.get('/api/maintenance', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const state = await maintenanceState();
    res.json({ maintenance: state.active, reason: state.reason });
  });
  // Admin-only runtime toggle. Registered before the /api auth middleware so
  // it stays reachable while maintenance is on (otherwise you could never
  // turn maintenance off through the API). Requires Redis — without it, use
  // the MAINTENANCE_MODE env var instead.
  app.post('/api/maintenance', (req, res) => {
    authenticateRequest(req, res, async () => {
      try {
        const [rows] = await pool.execute("SELECT 1 FROM user_roles WHERE user_id = ? AND role IN ('admin','super_admin') LIMIT 1", [req.user.id]);
        if (!rows.length) return res.status(403).json({ error: 'Admin access required.' });
        const enabled = req.body?.enabled === true || req.body?.enabled === 'true' || req.body?.enabled === 1 || req.body?.enabled === '1';
        await redisSetJson(MAINTENANCE_REDIS_KEY, enabled ? 1 : 0);
        const state = await maintenanceState();
        if (state.active !== enabled) {
          return res.status(503).json({ error: state.reason || 'Redis is unavailable — set MAINTENANCE_MODE env var instead.' });
        }
        res.json({ maintenance: enabled });
      } catch {
        res.status(500).json({ error: 'Could not update maintenance mode.' });
      }
    });
  });
  app.get('/api/app-version', async (_req, res) => {
    try {
      if (releaseCache.body && Date.now() - releaseCache.at < 5 * 60_000) {
        return res.json(releaseCache.body);
      }
      let body = null;
      for (const url of RELEASE_METADATA_URLS) {
        try {
          const response = await fetch(url, {
            signal: AbortSignal.timeout(6000),
            headers: { accept: 'application/json' },
          });
          if (response.ok) {
            body = await response.json();
            break;
          }
        } catch {
          // Try the next metadata source.
        }
      }
      if (!body) {
        // Keep serving a stale copy rather than flapping between "no release"
        // and an error when GitHub hiccups.
        if (releaseCache.body) return res.json(releaseCache.body);
        return res.status(404).json({ error: 'no_release' });
      }
      releaseCache = { at: Date.now(), body };
      res.json(body);
    } catch {
      if (releaseCache.body) return res.json(releaseCache.body);
      res.status(503).json({ error: 'release_unavailable' });
    }
  });
  app.use('/api', async (req, res, next) => {
    if (req.path === '/health') return next();
    if (req.path === '/maintenance/purge-expired-attachments' && process.env.PURGE_CRON_SECRET && req.get('x-cron-secret') === process.env.PURGE_CRON_SECRET) {
      req.cronAuthorized = true;
      return next();
    }
    if (req.path === '/queues/deliver' && process.env.QUEUES_WORKER_SECRET && req.get('x-queue-worker-secret') === process.env.QUEUES_WORKER_SECRET) {
      req.queueWorkerAuthorized = true;
      return next();
    }
    // Maintenance mode locks down every API route except the public status
    // probe itself (registered above, so it never reaches this middleware).
    const maintenance = await maintenanceState();
    if (maintenance.active) {
      return res.status(503).json({ error: 'maintenance', reason: maintenance.reason });
    }
    authenticateRequest(req, res, next);
  });
  app.post('/api/data', async (req, res) => {
    try {
      // Generous per-user ceiling; Redis-backed when configured, in-memory
      // otherwise so the query engine always has a throughput bound.
      const limited = await consumeRequestRateLimit(`data:${req.user.id}`, 600, 60_000);
      if (limited && !limited.allowed) {
        return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      }
      const result = await queryData(req.user.id, req.body);
      const change = changeFromDataRequest(req.body, result);
      // EZMSG-queued inserts are published by the drain worker once the row
      // is actually persisted — broadcasting now would point clients at a
      // message that does not exist in MariaDB yet.
      if (change && !result.queued) publishAfterResponse([change], req.user.id);
      const response = { ...result };
      delete response.realtimeRows;
      delete response.queued;
      res.json(response);
    }
    catch (error) {
      // Never leak driver/internal error details to clients.
      // ER_ = MariaDB driver codes; 5-char SQLSTATE = PostgreSQL driver codes.
      // Both are internal — never echo them to clients.
      const driverError = typeof error?.code === 'string'
        && (error.code.startsWith('ER_') || /^[0-9A-Z]{5}$/.test(error.code));
      if (driverError) {
        console.error('Data request failed:', error);
        return res.status(500).json({ error: 'The server could not complete the request.' });
      }
      if (isInfraError(error)) {
        console.error('Data request infrastructure failure:', error);
        return res.status(503).json({ error: 'The service is temporarily unavailable. Please try again.' });
      }
      const status = /not allowed|unknown table|unsupported|too many/i.test(error.message) ? 403 : 400;
      res.status(status).json({ error: error.message || 'Database request failed.' });
    }
  });
  app.post('/api/rpc', async (req, res) => {
    try {
      // RPCs drive multi-step writes (groups, polls, DMs) — cap per user so a
      // scripted client can't turn them into a write flood. /api/data has the
      // same style of limit; this endpoint previously had none.
      const limited = await consumeRequestRateLimit(`rpc:${req.user.id}`, 300, 60_000);
      if (limited && !limited.allowed) {
        return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      }
      const name = req.body?.name;
      const args = req.body?.args || {};
      const data = await callRpc(req.user.id, name, args);
      const changes = changesFromRpc(name, { ...args, _user_id: req.user.id }, data);
      if (changes.length) {
        await Promise.all([...new Set(changes.map((change) => change.table))].map(invalidateReadCache));
        publishAfterResponse(changes, req.user.id);
      }
      res.json({ data });
    }
    catch (error) {
      const driverError = typeof error?.code === 'string'
        && (error.code.startsWith('ER_') || /^[0-9A-Z]{5}$/.test(error.code));
      if (driverError) {
        console.error('RPC request failed:', error);
        return res.status(500).json({ error: 'The server could not complete the request.' });
      }
      if (isInfraError(error)) {
        console.error('RPC request infrastructure failure:', error);
        return res.status(503).json({ error: 'The service is temporarily unavailable. Please try again.' });
      }
      const status = /not allowed|admin access|unsupported|only the|must be|access required/i.test(error.message) ? 403 : 400;
      res.status(status).json({ error: error.message || 'Database action failed.' });
    }
  });
  // Admin-only EZMSG write-behind diagnostics: queue depth, in-flight
  // processing items, parked retries, and dead-letter count. Returns nulls
  // when Redis is not configured (EZMSG is off in that case anyway).
  app.get('/api/admin/ezmsg-stats', async (req, res) => {
    try {
      const [rows] = await pool.execute("SELECT 1 FROM user_roles WHERE user_id = ? AND role IN ('admin','super_admin') LIMIT 1", [req.user.id]);
      if (!rows.length) return res.status(403).json({ error: 'Admin access required.' });
      res.json({ ezmsg: await ezmsgStats(), enabled: process.env.REDIS_EZMSG === 'true' && !process.env.VERCEL });
    } catch {
      res.status(500).json({ error: 'Could not read queue stats.' });
    }
  });
  app.post('/api/notifications/test', async (req, res) => {
    try { res.json(await sendTestNotification(req.user.id)); }
    catch (error) { res.status(400).json({ ok: false, error: error.message }); }
  });
  app.get('/api/realtime/topic', async (req, res) => {
    try {
      const conversationId = String(req.query.conversation_id || '');
      if (conversationId) {
        // Conversation topics are only handed to actual members — the topic
        // name itself is an HMAC, but membership is still verified so a leaked
        // id cannot subscribe a non-member to live message traffic. Cached via
        // the epoch-validated read cache: conversation_members writes bump the
        // epoch, so revocations propagate on the next request.
        const isMember = await cachedRead(req.user.id, 'conversation_members', { conversation_id: conversationId }, async () => {
          const [members] = await pool.execute(
            'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
            [conversationId, req.user.id],
          );
          return members.length > 0;
        });
        if (!isMember) return res.status(403).json({ error: 'Not a member of this conversation.' });
        return res.json({ topic: mariaDbConversationTopic(conversationId) });
      }
      res.json({ topic: mariaDbRealtimeTopic(req.user.id) });
    } catch (error) { res.status(503).json({ error: error.message || 'Live updates are not configured.' }); }
  });
  // Mints a short-lived ticket the client presents when opening the /ws
  // realtime socket. The hub verifies it and binds the connection to this
  // user — no shared secret ships in the client bundle anymore.
  app.get('/api/realtime/ws-ticket', (req, res) => {
    const ticket = issueWsTicket(req.user.id);
    if (!ticket) return res.status(503).json({ error: 'Live updates are not configured.' });
    res.set('Cache-Control', 'no-store').json({ ticket });
  });
  // Discord-style link previews: the server fetches + parses OG metadata so
  // clients never hit CORS or SSRF. Rate-limited per user; results cached.
  app.get('/api/link-preview', async (req, res) => {
    try {
      const url = String(req.query.url || '');
      if (!url || url.length > 2048) return res.status(400).json({ error: 'A url query parameter is required.' });
      const rl = await consumeRequestRateLimit(`linkprev:${req.user.id}`, 30, 60_000);
      if (!rl.allowed) return res.status(429).json({ error: 'Too many preview requests.' });
      const preview = await getLinkPreview(url);
      res.set('Cache-Control', 'private, max-age=300').json(preview);
    } catch (error) {
      // Validation/SSRF/fetch failures return a soft-empty preview so the
      // client can simply not render a card rather than treat it as fatal.
      res.status(200).json({ url: String(req.query.url || ''), title: null, description: null, image: null, site_name: null, error: error.message || 'Preview unavailable.' });
    }
  });
  app.post('/api/storage/profile-upload', async (req, res) => {
    const { bucket, contentType, size } = req.body || {};
    if (!['avatars', 'banners'].includes(bucket)) return res.status(400).json({ error: 'Unsupported profile image bucket.' });
    const allowedTypes = bucket === 'banners' ? BANNER_UPLOAD_TYPES : PROFILE_UPLOAD_TYPES;
    if (!allowedTypes.has(contentType)) {
      return res.status(400).json({ error: bucket === 'banners' ? 'Only JPEG, GIF, and MP4/WebM banner media are supported.' : 'Only JPEG and GIF profile images are supported.' });
    }
    if (!Number.isFinite(size) || size <= 0 || size > MAX_PROFILE_IMAGE_BYTES) {
      return res.status(413).json({ error: 'Maximum file size is 25 MB.' });
    }

    const limited = await consumeRequestRateLimit(`profile-upload:${req.user.id}`, 60, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many uploads. Please slow down and try again.' });
    }
    if (bucketStorageEnabled()) {
      // Best-effort: bucket setup failures are logged, not fatal — presigned
      // URLs are minted locally and the bucket API creates buckets on demand.
      await bucketEnsureBuckets();
      const path = `${req.user.id}/${bucket === 'avatars' ? 'avatar' : 'banner'}`;
      const uploadUrl = bucketPresignUpload(bucket, path);
      res.json({ mode: 'bucket', path, uploadUrl, publicUrl: bucketObjectUrl(bucket, path), contentType });
      return;
    }
    try {
      const path = `${req.user.id}/${bucket === 'avatars' ? 'avatar' : 'banner'}`;
      const { data, error } = await getSupabaseAdmin().storage.from(bucket).createSignedUploadUrl(path, { upsert: true });
      if (error || !data?.token) throw error || new Error('Could not create a secure upload link.');
      const { data: publicData } = getSupabaseAdmin().storage.from(bucket).getPublicUrl(path);
      res.json({ path, token: data.token, publicUrl: publicData.publicUrl });
    } catch (error) {
      console.error('Profile image upload link failed:', error);
      res.status(503).json({ error: 'Profile image storage is not configured.' });
    }
  });
  app.post('/api/storage/chat-upload', async (req, res) => {
    const { bucket, path, size } = req.body || {};
    let { contentType } = req.body || {};
    const pathParts = typeof path === 'string' ? path.split('/') : [];
    if (!CHAT_UPLOAD_BUCKETS.has(bucket) || typeof path !== 'string' || path.length > 512
      || pathParts[0] !== req.user.id || pathParts.length < 3 || pathParts.length > 8
      || pathParts.some((part) => !part || part === '.' || part === '..')) {
      return res.status(400).json({ error: 'Invalid chat upload path.' });
    }
    // The folder segment scopes who can later read the file via chat-read:
    // 'global'/'announcements' are world-readable, anything else must be a
    // conversation the uploader actually belongs to.
    const scope = pathParts[1];
    if (scope !== 'global' && scope !== 'announcements') {
      const isMember = await cachedRead(req.user.id, 'conversation_members', { conversation_id: scope }, async () => {
        const [members] = await pool.execute(
          'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
          [scope, req.user.id],
        );
        return members.length > 0;
      });
      if (!isMember) return res.status(403).json({ error: 'You cannot upload media to this conversation.' });
    }
    const limited = await consumeRequestRateLimit(`chat-upload:${req.user.id}`, 120, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many uploads. Please slow down and try again.' });
    }
    const maxBytes = Math.min(CHAT_UPLOAD_LIMITS[bucket] ?? MAX_CHAT_UPLOAD_BYTES, MAX_CHAT_UPLOAD_BYTES);
    if (!Number.isFinite(size) || size <= 0 || size > maxBytes) {
      return res.status(413).json({ error: `Maximum file size is ${chatUploadLimitLabel(maxBytes)}.` });
    }
    // contentType is echoed back to the client and used for the storage PUT —
    // only accept well-formed MIME types so arbitrary strings can't be smuggled.
    // MediaRecorder sends types like "audio/webm;codecs=opus" — strip parameters
    // before validating so those uploads aren't rejected.
    if (contentType !== undefined && contentType !== null && contentType !== '') {
      if (typeof contentType !== 'string' || contentType.length > 100) {
        return res.status(400).json({ error: 'Invalid content type.' });
      }
      const normalized = contentType.split(';')[0].trim();
      if (!/^[\w.+-]+\/[\w.+-]+$/.test(normalized)) {
        return res.status(400).json({ error: 'Invalid content type.' });
      }
      if (bucket === 'chat-voice' && !normalized.startsWith('audio/')) {
        return res.status(400).json({ error: 'Voice uploads must be audio.' });
      }
      contentType = normalized;
    }
    if (bucketStorageEnabled()) {
      // Best-effort: bucket setup failures are logged, not fatal — presigned
      // URLs are minted locally and the bucket API creates buckets on demand.
      await bucketEnsureBuckets();
      const uploadUrl = bucketPresignUpload(bucket, path);
      res.json({ mode: 'bucket', path, uploadUrl, publicUrl: bucketObjectUrl(bucket, path), contentType });
      return;
    }
    try {
      const { data, error } = await getSupabaseAdmin().storage.from(bucket).createSignedUploadUrl(path);
      if (error || !data?.token) throw error || new Error('Could not create upload link.');
      const { data: publicData } = getSupabaseAdmin().storage.from(bucket).getPublicUrl(path);
      res.json({ path, token: data.token, publicUrl: publicData.publicUrl, contentType });
    } catch (error) {
      console.error('Chat media upload link failed:', error);
      res.status(503).json({ error: 'Chat media storage is not configured.' });
    }
  });
  // CORS-free upload fallback: the browser PUTs chat media straight to the
  // bucket API, but that edge sometimes drops CORS headers on the preflight.
  // When the direct PUT fails client-side, the bytes come through here and
  // the server performs the presigned PUT itself — no browser CORS involved.
  app.post('/api/storage/chat-upload-put', async (req, res) => {
    const bucket = req.get('x-upload-bucket');
    const path = req.get('x-upload-path');
    const contentType = (req.get('content-type') || 'application/octet-stream').split(';')[0].trim();
    const pathParts = typeof path === 'string' ? path.split('/') : [];
    if (!bucketStorageEnabled()) return res.status(503).json({ error: 'Bucket storage is not configured.' });
    if (!CHAT_UPLOAD_BUCKETS.has(bucket) || typeof path !== 'string' || path.length > 512
      || pathParts[0] !== req.user.id || pathParts.length < 3 || pathParts.length > 8
      || pathParts.some((part) => !part || part === '.' || part === '..')) {
      return res.status(400).json({ error: 'Invalid chat upload path.' });
    }
    const scope = pathParts[1];
    if (scope !== 'global' && scope !== 'announcements') {
      const isMember = await cachedRead(req.user.id, 'conversation_members', { conversation_id: scope }, async () => {
        const [members] = await pool.execute(
          'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
          [scope, req.user.id],
        );
        return members.length > 0;
      });
      if (!isMember) return res.status(403).json({ error: 'You cannot upload media to this conversation.' });
    }
    const limited = await consumeRequestRateLimit(`chat-upload-put:${req.user.id}`, 60, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many uploads. Please slow down and try again.' });
    }
    const body = req.body;
    const size = Buffer.isBuffer(body) ? body.length : 0;
    const maxBytes = Math.min(CHAT_UPLOAD_LIMITS[bucket] ?? MAX_CHAT_UPLOAD_BYTES, MAX_CHAT_UPLOAD_BYTES);
    if (!size || size > maxBytes) {
      return res.status(413).json({ error: `Maximum file size is ${chatUploadLimitLabel(maxBytes)}.` });
    }
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(contentType)) {
      return res.status(400).json({ error: 'Invalid content type.' });
    }
    if (bucket === 'chat-voice' && !contentType.startsWith('audio/')) {
      return res.status(400).json({ error: 'Voice uploads must be audio.' });
    }
    try {
      await bucketEnsureBuckets();
      const uploadUrl = bucketPresignUpload(bucket, path);
      const put = await fetch(uploadUrl, {
        method: 'PUT',
        body,
        headers: { 'Content-Type': contentType },
      });
      if (!put.ok) {
        const errorText = await put.text().catch(() => '');
        console.error('Proxied bucket upload failed:', { status: put.status, errorText });
        return res.status(502).json({ error: `Upload failed (${put.status}).` });
      }
      res.json({ publicUrl: bucketObjectUrl(bucket, path) });
    } catch (error) {
      console.error('Proxied chat upload failed:', error);
      res.status(502).json({ error: 'Upload failed.' });
    }
  });
  app.post('/api/storage/chat-read', async (req, res) => {
    // Signing hits Redis/Supabase per batch — cap so media-heavy scrolling
    // can't be turned into a signing-request flood.
    const limited = await consumeRequestRateLimit(`chat-read:${req.user.id}`, 240, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many media requests. Please slow down.' });
    }
    const storage = getSupabaseAdmin();
    const batch = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : null;
    const items = batch || [req.body || {}];
    const validated = [];
    for (const item of items) {
      const { bucket, path } = item || {};
      const parts = typeof path === 'string' ? path.split('/') : [];
      if (!CHAT_UPLOAD_BUCKETS.has(bucket) || parts.length < 3 || parts.length > 8
        || parts.some((part) => !part || part === '.' || part === '..') || path.length > 512) {
        return res.status(400).json({ error: 'Invalid media path.' });
      }
      validated.push({ bucket, path, scope: parts[1] });
    }
    try {
      // One membership lookup per conversation scope covers every item in the batch.
      const scopes = [...new Set(validated.map((item) => item.scope))]
        .filter((scope) => scope !== 'global' && scope !== 'announcements');
      for (const scope of scopes) {
        // Membership is epoch-cached: media-heavy scrolling re-checks the
        // same conversations constantly, and conversation_members writes
        // invalidate via the read-cache epoch.
        const isMember = await cachedRead(req.user.id, 'conversation_members', { conversation_id: scope }, async () => {
          const [members] = await pool.execute(
            'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
            [scope, req.user.id],
          );
          return members.length > 0;
        });
        if (!isMember) return res.status(403).json({ error: 'You cannot access this conversation media.' });
      }
      if (bucketStorageEnabled()) {
        // Bucket mode: chat buckets stay private — membership was verified
        // above, now mint short-lived presigned GETs. Cache them like the
        // Supabase signed URLs (50 min of a 60 min lifetime).
        const bucketSignCacheKey = ({ bucket, path }) =>
          `veyra:v1:sign:bucket:${bucket}:${createHash('sha256').update(path).digest('hex').slice(0, 32)}`;
        const signed = await Promise.all(validated.map(async ({ bucket, path }) => {
          const key = bucketSignCacheKey({ bucket, path });
          const cached = await redisGetJson(key);
          if (cached) return { key: `${bucket}/${path}`, url: cached };
          const url = bucketPresignDownload(bucket, path);
          if (url) await redisSetJson(key, url, 3000);
          return { key: `${bucket}/${path}`, url };
        }));
        if (batch) {
          const urls = {};
          for (const entry of signed) if (entry.url) urls[entry.key] = entry.url;
          res.set('Cache-Control', 'private, max-age=300').json({ urls, expiresIn: 3600 });
          return;
        }
        const url = signed[0]?.url;
        if (!url) return res.status(404).json({ error: 'Media is missing or unavailable.' });
        res.set('Cache-Control', 'private, max-age=300').json({ url, expiresIn: 3600 });
        return;
      }
      // Signed URLs are bearer credentials but identical for every authorized
      // viewer of the same object — cache them in Redis for 50 minutes (the
      // URLs themselves live 60) to avoid a Supabase round-trip per view.
      const signCacheKey = ({ bucket, path }) =>
        `veyra:v1:sign:${bucket}:${createHash('sha256').update(path).digest('hex').slice(0, 32)}`;
      const signed = await Promise.all(validated.map(async ({ bucket, path }) => {
        const key = signCacheKey({ bucket, path });
        const cached = await redisGetJson(key);
        if (cached) return { key: `${bucket}/${path}`, url: cached };
        const { data, error } = await storage.storage.from(bucket).createSignedUrl(path, 3600);
        const url = error ? null : data?.signedUrl || null;
        if (url) await redisSetJson(key, url, 3000);
        return { key: `${bucket}/${path}`, url };
      }));
      if (batch) {
        const urls = {};
        for (const entry of signed) if (entry.url) urls[entry.key] = entry.url;
        res.set('Cache-Control', 'private, max-age=300').json({ urls, expiresIn: 3600 });
        return;
      }
      const url = signed[0]?.url;
      if (!url) return res.status(404).json({ error: 'Media is missing or unavailable.' });
      res.set('Cache-Control', 'private, max-age=300').json({ url, expiresIn: 3600 });
    } catch (error) {
      console.error('Chat media read signing failed:', error);
      res.status(503).json({ error: 'Chat media storage is unavailable.' });
    }
  });
  // GIF picker favorites — synced per user so they follow the account across
  // devices. `payload` is AES-256-GCM encrypted at rest like message content;
  // decryptField tolerates plaintext rows and missing-key deployments.
  app.get('/api/gif-favorites', async (req, res) => {
    const limited = await consumeRequestRateLimit(`gif-favorites-read:${req.user.id}`, 120, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    try {
      const [rows] = await pool.execute(
        'SELECT gif_id, payload FROM gif_favorites WHERE user_id = ? ORDER BY created_at DESC LIMIT 200',
        [req.user.id],
      );
      const favorites = [];
      for (const row of rows) {
        try {
          favorites.push(JSON.parse(decryptField(row.payload)));
        } catch { /* skip a corrupt row rather than failing the whole list */ }
      }
      res.json({ favorites });
    } catch (error) {
      console.error('GIF favorites read failed:', error);
      res.status(503).json({ error: 'Could not load GIF favorites.' });
    }
  });
  app.post('/api/gif-favorites', async (req, res) => {
    const gif = req.body?.gif;
    const id = typeof gif?.id === 'string' ? gif.id.slice(0, 64) : '';
    const previewUrl = typeof gif?.previewUrl === 'string' ? gif.previewUrl.slice(0, 2048) : '';
    const sendUrl = typeof gif?.sendUrl === 'string' ? gif.sendUrl.slice(0, 2048) : '';
    if (!id || !sendUrl || !/^https:\/\//.test(sendUrl)) {
      return res.status(400).json({ error: 'Invalid GIF.' });
    }
    const limited = await consumeRequestRateLimit(`gif-favorites:${req.user.id}`, 120, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many favorite updates. Please slow down.' });
    }
    const clean = {
      id,
      title: String(gif?.title || 'GIF').slice(0, 200),
      previewUrl: previewUrl || sendUrl,
      sendUrl,
      width: Number.isFinite(gif?.width) ? Math.max(0, Math.floor(gif.width)) : 0,
      height: Number.isFinite(gif?.height) ? Math.max(0, Math.floor(gif.height)) : 0,
    };
    try {
      await pool.execute(
        'INSERT INTO gif_favorites (user_id, gif_id, payload) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload)',
        [req.user.id, id, encryptField(JSON.stringify(clean))],
      );
      res.json({ ok: true });
    } catch (error) {
      console.error('GIF favorite save failed:', error);
      res.status(503).json({ error: 'Could not save GIF favorite.' });
    }
  });
  app.delete('/api/gif-favorites/:gifId', async (req, res) => {
    const limited = await consumeRequestRateLimit(`gif-favorites-write:${req.user.id}`, 120, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many favorite updates. Please slow down.' });
    }
    const gifId = String(req.params.gifId || '').slice(0, 64);
    if (!gifId) return res.status(400).json({ error: 'Invalid GIF id.' });
    try {
      await pool.execute('DELETE FROM gif_favorites WHERE user_id = ? AND gif_id = ?', [req.user.id, gifId]);
      res.json({ ok: true });
    } catch (error) {
      console.error('GIF favorite delete failed:', error);
      res.status(503).json({ error: 'Could not remove GIF favorite.' });
    }
  });
  // Worker endpoint for optional Altare Queues consumers. A queue worker posts
  // jobs of type "notifications.deliver" here to perform the actual ntfy send.
  app.post('/api/queues/deliver', async (req, res) => {
    if (!req.queueWorkerAuthorized) return res.status(403).json({ error: 'Queue worker authorization required.' });
    const { server, topic, title, message } = req.body || {};
    try {
      const ok = await deliverPushNotification({ server, topic, title, message });
      res.json({ ok });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message || 'Notification delivery failed.' });
    }
  });
  app.post('/api/maintenance/purge-expired-attachments', async (req, res) => {
    if (!req.cronAuthorized) {
      const [rows] = await pool.execute("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'super_admin' LIMIT 1", [req.user.id]);
      if (!rows.length) return res.status(403).json({ error: 'Super admin access required.' });
    }
    try {
      const attachments = await purgeExpiredAttachments();
      const authCleanup = await cleanupExpiredAuthArtifacts();
      res.json({ ...attachments, authCleanup });
    }
    catch (error) { res.status(500).json({ error: error.message || 'Attachment cleanup failed.' }); }
  });
  app.use((error, _req, res, _next) => {
    console.error('API request failed:', error);
    res.status(error.status || 500).json({ error: error.status ? error.message : 'The server could not complete the request.' });
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  return app;
}
