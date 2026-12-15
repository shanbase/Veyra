import express from 'express';
import compression from 'compression';
import { waitUntil } from '@vercel/functions';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pool, isPostgres, regionStore, regionForCountry, autoMaintenanceState, startDbHealthMonitor } from './db.mjs';
import { queryData } from '../api/data.mjs';
import { callRpc } from '../api/rpc.mjs';
import { sendTestNotification, deliverFcmJob } from '../services/notifications.mjs';
import {
  applyCallAction,
  createCallSession,
  getActiveCallForConversation,
  getCallHistory,
  getCallSession,
  getRecentCallOutcomes,
  noteCallMediaJoin,
  publishCallRinging,
  ringCallMembers,
  signCallAction,
  syncCallFromLiveKit,
  verifyCallAction,
} from '../services/calls.mjs';
import { purgeExpiredAttachments, cleanupExpiredAuthArtifacts } from '../maintenance/maintenance.mjs';
import { authenticateRequest, registerAuthRoutes } from '../api/auth.mjs';
import { requestSessionToken, hashToken } from '../api/auth/shared.mjs';
import { changesFromRpc, changeFromDataRequest, mariaDbRealtimeTopic, mariaDbConversationTopic, publishMariaDbChanges } from '../realtime/realtime.mjs';
import { getSupabaseAdmin } from '../services/supabase-admin.mjs';
import { invalidateReadCache, consumeRateLimit, redisGetJson, redisSetJson, ezmsgStats, warmRedis, cachedRead } from '../services/redis.mjs';
import { assertEncryptionConfig, encryptionEnabled, encryptField, decryptField } from '../services/encryption.mjs';
import { bucketStorageEnabled, bucketConfig, bucketEnsureBuckets, bucketObjectUrl, bucketPresignUpload, bucketPresignDownload } from '../services/storage.mjs';
import { issueWsTicket } from '../realtime/ws-ticket.mjs';
import { PERMISSIONS, hasPerm, computeChannelPermissions } from '../api/rpc/permissions.mjs';
import { getLinkPreview } from '../services/linkPreview.mjs';
import { assertQueuesConfig } from '../services/queues.mjs';

const MAX_PROFILE_IMAGE_BYTES = 25 * 1024 * 1024;

function publishAfterResponse(changes, actorId) {
  const pending = Promise.resolve()
    .then(() => publishMariaDbChanges(changes, actorId))
    .catch((error) => console.warn('Realtime publish failed:', error instanceof Error ? error.message : 'unknown error'));
  try {
    waitUntil(pending);
  } catch {
  }
}

const MAINTENANCE_REDIS_KEY = 'veyra:v1:maintenance';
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
const BANNER_UPLOAD_TYPES = new Set([...PROFILE_UPLOAD_TYPES, 'video/mp4', 'video/webm']);
const CHAT_UPLOAD_BUCKETS = new Set(['chat-images', 'chat-videos', 'chat-voice']);
const BUCKET_MEDIA_BUCKETS = '(?:avatars|banners|chat-images|chat-videos|chat-voice)';
// Stored media URLs embed whatever BUCKET_API_URL was configured at upload
// time; bucket hosts are ephemeral (Altare quick tunnels rotate on restart),
// so responses rewrite any /b/<bucket>/<key> URL onto the current base. The
// presign HMAC covers method+path+exp only — the host is not signed, so
// existing ?sig=&exp= queries stay valid after the rewrite.
const BUCKET_MEDIA_URL_RE = new RegExp(`(https?://)[^/\\s"']+(/b/${BUCKET_MEDIA_BUCKETS}/[^\\s"']*)`, 'g');

function rewriteBucketMediaUrls(value, base, depth = 0) {
  if (value == null || depth > 8) return value;
  if (typeof value === 'string') {
    if (!value.includes('://') || !value.includes('/b/')) return value;
    return value.replace(BUCKET_MEDIA_URL_RE, (_m, _proto, path) => `${base}${path}`);
  }
  if (Array.isArray(value)) return value.map((item) => rewriteBucketMediaUrls(item, base, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = rewriteBucketMediaUrls(item, base, depth + 1);
    return out;
  }
  return value;
}

// Constant-time secret compare for header/HMAC secrets (codebase standard,
// cf. server/api/auth/shared.mjs). Length is checked first because
// timingSafeEqual throws on mismatched lengths.
function secretEquals(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !actual || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
const CHAT_UPLOAD_LIMITS = {
  'chat-images': 50 * 1024 * 1024,
  'chat-videos': 50 * 1024 * 1024,
  'chat-voice': 45 * 1024 * 1024,
};
const MAX_CHAT_UPLOAD_BYTES = Math.max(...Object.values(CHAT_UPLOAD_LIMITS));

function chatUploadLimitLabel(bytes) {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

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
  app.set('trust proxy', 1);
  app.use(compression());
  app.use('/api/storage/chat-upload-put', express.raw({ type: () => true, limit: '35mb' }));
  app.use('/api/storage/profile-upload-put', express.raw({ type: () => true, limit: '30mb' }));
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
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
      "form-action 'self'",
    ].join('; '));
    if (process.env.NODE_ENV === 'production' && String(process.env.APP_URL || '').startsWith('https://')) {
      res.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    }
    next();
  });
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
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api')) return next();
    const cfg = bucketConfig();
    if (!cfg) return next();
    const sendJson = res.json.bind(res);
    res.json = (body) => sendJson(rewriteBucketMediaUrls(body, cfg.base));
    next();
  });
  registerAuthRoutes(app);
  app.get('/api/health', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ ok: true, database: 'connected' }); }
    catch { res.status(503).json({ ok: false, database: 'unavailable' }); }
  });
  app.get('/api/visit', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`visit:${req.ip}`, 60, 60_000);
      if (limited && !limited.allowed) return res.status(429).end();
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
    } catch {  }
    res.status(204).end();
  });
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
        }
      }
      if (!body) {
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
  // Signed URL for publicly-displayed profile media (avatars/banners/server
  // icons) without requiring a session. Bucket objects need presigning;
  // Supabase chat-images need a signed URL; public buckets pass through.
  async function resolvePublicMediaUrl(storedUrl) {
    if (!storedUrl || typeof storedUrl !== 'string') return null;
    try {
      if (bucketStorageEnabled()) {
        const m = storedUrl.match(/\/b\/([^/]+)\/(.+?)(?:\?.*)?$/);
        if (m) return bucketPresignDownload(m[1], decodeURIComponent(m[2]));
        return storedUrl;
      }
      const m = storedUrl.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+?)(?:\?.*)?$/);
      if (m && m[1] === 'chat-images') {
        const { data } = await getSupabaseAdmin().storage.from('chat-images').createSignedUrl(decodeURIComponent(m[2]), 3600);
        if (data?.signedUrl) return data.signedUrl;
      }
      return storedUrl;
    } catch {
      return storedUrl;
    }
  }
  // Public, read-only profile snapshot for the landing-page preview.
  // Whitelisted display fields only — never auth, session, or preference data.
  app.get('/api/public-profile', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`public-profile:${req.ip}`, 60, 60_000);
      if (limited && !limited.allowed) return res.status(429).json({ error: 'Too many requests.' });
      const username = String(req.query.username || '').trim().toLowerCase().slice(0, 32);
      if (!/^[a-z0-9_]+$/.test(username)) return res.status(400).json({ error: 'Invalid username.' });
      // Only explicitly designated preview profiles are public (default: the
      // developer's own). Everyone else 404s exactly like a missing profile,
      // so this cannot be used to enumerate or scrape other users unauthenticated.
      const publicUsernames = (process.env.PUBLIC_PROFILE_USERNAMES || 'shanbase')
        .split(',')
        .map((u) => u.trim().toLowerCase())
        .filter(Boolean);
      if (!publicUsernames.includes(username)) return res.status(404).json({ error: 'Profile not found.' });
      const [rows] = await pool.execute(
        "SELECT id, username, display_name, avatar_url, banner_url, banner_gradient, banner_media_kind, bio, pronouns, status_mode, custom_status_text, custom_status_emoji, custom_status_expires_at, badges, interests, languages_spoken, profile_song, profile_layout, tag_server_id, created_at FROM profiles WHERE LOWER(username) = ? AND (status IS NULL OR status = 'active') LIMIT 1",
        [username],
      );
      const profile = rows[0];
      if (!profile) return res.status(404).json({ error: 'Profile not found.' });
      const [linkRows] = await pool.execute(
        'SELECT id, label, url FROM profile_links WHERE user_id = ? ORDER BY position ASC, created_at ASC',
        [profile.id],
      );
      let tag = null;
      if (profile.tag_server_id) {
        const [tagRows] = await pool.execute(
          'SELECT name, icon_url, tag_color FROM servers WHERE id = ? LIMIT 1',
          [profile.tag_server_id],
        );
        if (tagRows[0]) {
          tag = {
            name: tagRows[0].name,
            icon_url: await resolvePublicMediaUrl(tagRows[0].icon_url),
            color: tagRows[0].tag_color || null,
          };
        }
      }
      res.set('Cache-Control', 'public, max-age=60');
      res.json({
        username: profile.username,
        display_name: profile.display_name,
        avatar_url: await resolvePublicMediaUrl(profile.avatar_url),
        banner_url: await resolvePublicMediaUrl(profile.banner_url),
        banner_media_kind: profile.banner_media_kind || 'image',
        banner_gradient: profile.banner_gradient,
        bio: profile.bio,
        pronouns: profile.pronouns,
        status_mode: profile.status_mode,
        custom_status_text: profile.custom_status_text,
        custom_status_emoji: profile.custom_status_emoji,
        custom_status_expires_at: profile.custom_status_expires_at,
        badges: profile.badges,
        interests: profile.interests,
        languages_spoken: profile.languages_spoken,
        profile_song: profile.profile_song,
        profile_layout: profile.profile_layout,
        links: linkRows,
        tag,
        created_at: profile.created_at,
      });
    } catch {
      res.status(500).json({ error: 'Could not load profile.' });
    }
  });
  // LiveKit webhook: maintains voice_channel_occupancy for vc: rooms and
  // nudges server members via a synthetic conversations realtime change so
  // sidebars refresh occupant lists live. HMAC-verified with the API secret
  // (LiveKit signs an HS256 JWT whose sha256 claim covers the raw body).
  async function publishVoiceOccupancyChange(channelId) {
    try {
      const [rows] = await pool.execute('SELECT server_id FROM conversations WHERE id = ? LIMIT 1', [channelId]);
      const serverId = rows[0]?.server_id;
      if (!serverId) return;
      await publishMariaDbChanges([
        {
          schema: 'public',
          table: 'conversations',
          eventType: 'UPDATE',
          operation: 'update',
          keys: { id: channelId, server_id: serverId },
          columns: ['voice_occupants'],
        },
      ]);
    } catch { void 0; }
  }
  app.post('/api/calls/webhook', async (req, res) => {
    try {
      const secret = process.env.LIVEKIT_API_SECRET;
      const apiKey = process.env.LIVEKIT_API_KEY;
      if (!secret) return res.status(503).json({ error: 'Calls are not configured.' });
      const auth = String(req.get('authorization') || '');
      const jwt = auth.replace(/^Bearer\s+/i, '');
      const parts = jwt.split('.');
      if (parts.length !== 3) return res.status(401).json({ error: 'Invalid webhook signature.' });
      const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url');
      if (!secretEquals(parts[2], expected)) return res.status(401).json({ error: 'Invalid webhook signature.' });
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (claims.iss && apiKey && claims.iss !== apiKey) return res.status(401).json({ error: 'Invalid webhook signature.' });
      // Replay guard: LiveKit webhook JWTs carry exp; reject long-expired
      // ones (10 min skew for clock drift + provider retries) so a captured
      // webhook cannot finalize future calls in the same persistent room.
      if (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now() - 10 * 60_000) {
        return res.status(401).json({ error: 'Invalid webhook signature.' });
      }
      const raw = req.rawBody ? Buffer.from(req.rawBody) : Buffer.alloc(0);
      const checksum = createHash('sha256').update(raw).digest('base64');
      if (!claims.sha256 || claims.sha256 !== checksum) return res.status(401).json({ error: 'Invalid webhook signature.' });

      const event = req.body || {};
      const roomName = String(event.room?.name || '');
      // DM/group call rooms keep call_sessions in sync with real media
      // presence so a killed client still ends the call for everyone.
      if (roomName.startsWith('dm:') || roomName.startsWith('gc:')) {
        await syncCallFromLiveKit(
          roomName,
          String(event.event || ''),
          String(event.participant?.identity || ''),
        );
      }
      if (roomName.startsWith('vc:')) {
        const channelId = roomName.slice(3);
        const userId = String(event.participant?.identity || '');
        if (/^[0-9a-fA-F-]{36}$/.test(channelId)) {
          if (event.event === 'participant_joined' && /^[0-9a-fA-F-]{36}$/.test(userId)) {
            if (isPostgres) {
              await pool.execute(
                'INSERT INTO voice_channel_occupancy (channel_id, user_id) VALUES (?, ?) ON CONFLICT (channel_id, user_id) DO NOTHING',
                [channelId, userId],
              );
            } else {
              await pool.execute(
                'INSERT INTO voice_channel_occupancy (channel_id, user_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)',
                [channelId, userId],
              );
            }
            await publishVoiceOccupancyChange(channelId);
          } else if (event.event === 'participant_left' && userId) {
            await pool.execute('DELETE FROM voice_channel_occupancy WHERE channel_id = ? AND user_id = ?', [channelId, userId]);
            await publishVoiceOccupancyChange(channelId);
          } else if (event.event === 'room_finished') {
            await pool.execute('DELETE FROM voice_channel_occupancy WHERE channel_id = ?', [channelId]);
            await publishVoiceOccupancyChange(channelId);
          }
        }
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Webhook failed.' });
    }
  });
  // Native (no-WebView) call actions: Android's incoming-call Accept/Decline
  // runs before Capacitor/React exist, so it authenticates with the short-
  // lived HMAC action_token minted into the FCM payload — never a session.
  app.post('/api/calls/native-action', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`calls-native:${req.ip}`, 30, 60_000);
      if (limited && !limited.allowed) return res.status(429).json({ error: 'Too many requests.' });
      const { call_id: callId, user_id: userId, action, token } = req.body || {};
      if (!callId || !userId || !action || !token) return res.status(400).json({ error: 'Missing call action fields.' });
      if (!verifyCallAction(String(callId), String(userId), String(token))) {
        return res.status(403).json({ error: 'Invalid or expired call action token.' });
      }
      const result = await applyCallAction({ callId: String(callId), userId: String(userId), action: String(action) });
      if (result.error) return res.status(result.status || 400).json({ error: result.error, state: result.state });
      res.json({ ok: true, state: result.state });
    } catch {
      res.status(500).json({ error: 'Call action failed.' });
    }
  });
  app.use('/api', async (req, res, next) => {
    if (req.path === '/health') return next();
    if (req.path === '/maintenance/purge-expired-attachments' && process.env.PURGE_CRON_SECRET && secretEquals(req.get('x-cron-secret'), process.env.PURGE_CRON_SECRET)) {
      req.cronAuthorized = true;
      return next();
    }
    if (req.path === '/queues/deliver' && process.env.QUEUES_WORKER_SECRET && secretEquals(req.get('x-queue-worker-secret'), process.env.QUEUES_WORKER_SECRET)) {
      req.queueWorkerAuthorized = true;
      return next();
    }
    const maintenance = await maintenanceState();
    if (maintenance.active) {
      return res.status(503).json({ error: 'maintenance', reason: maintenance.reason });
    }
    authenticateRequest(req, res, next);
  });
  // LiveKit call token: validates DM membership server-side, then mints a
  // short-lived room JWT. Media itself never touches this API/Vercel.
  app.post('/api/calls/token', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`calls:${req.user.id}`, 30, 60_000);
      if (limited && !limited.allowed) return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      const apiKey = process.env.LIVEKIT_API_KEY;
      const apiSecret = process.env.LIVEKIT_API_SECRET;
      // Browsers on https pages require wss:// signaling (mixed content).
      // LIVEKIT_WSS_URL (tunnel/domain in front of the SFU) wins when set.
      const lkUrl = process.env.LIVEKIT_WSS_URL || process.env.LIVEKIT_URL;
      if (!apiKey || !apiSecret || !lkUrl) return res.status(503).json({ error: 'Calls are not configured.' });
      const body = req.body || {};
      const channelId = String(body.channel_id || '');
      const conversationId = String(body.conversation_id || '');
      let room;
      if (channelId) {
        if (!/^[0-9a-fA-F-]{36}$/.test(channelId)) return res.status(400).json({ error: 'Invalid channel.' });
        const [chRows] = await pool.execute(
          "SELECT server_id, user_limit FROM conversations WHERE id = ? AND kind = 'voice' LIMIT 1",
          [channelId],
        );
        if (!chRows.length) return res.status(404).json({ error: 'Voice channel not found.' });
        const serverId = chRows[0].server_id;
        const [memberRows] = await pool.execute(
          'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
          [serverId, req.user.id],
        );
        if (!memberRows.length) return res.status(403).json({ error: 'You are not a member of this server.' });
        const bits = await computeChannelPermissions(req.user.id, channelId).catch(() => null);
        if (!bits || !hasPerm(bits, PERMISSIONS.VIEW_CHANNEL)) {
          return res.status(403).json({ error: 'You do not have permission to join this voice channel.' });
        }
        const userLimit = Number(chRows[0].user_limit || 0);
        if (userLimit > 0) {
          try {
            const [occRows] = await pool.execute(
              'SELECT COUNT(*) AS n FROM voice_channel_occupancy WHERE channel_id = ? AND user_id <> ?',
              [channelId, req.user.id],
            );
            if (Number(occRows[0]?.n || 0) >= userLimit) {
              return res.status(409).json({ error: 'This voice channel is full.' });
            }
          } catch { void 0; }
        }
        room = `vc:${channelId}`;
      } else if (conversationId) {
        if (!/^[0-9a-fA-F-]{36}$/.test(conversationId)) return res.status(400).json({ error: 'Invalid conversation.' });
        const [rows] = await pool.execute(
          'SELECT c.is_group FROM conversations c JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = ? WHERE c.id = ? LIMIT 1',
          [req.user.id, conversationId],
        );
        if (!rows.length) return res.status(403).json({ error: 'You are not a member of this conversation.' });
        room = rows[0].is_group ? `gc:${conversationId}` : `dm:${conversationId}`;
      } else {
        return res.status(400).json({ error: 'Missing conversation_id or channel_id.' });
      }
      const now = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const payload = {
        iss: apiKey,
        sub: req.user.id,
        name: req.user.display_name || req.user.username || 'User',
        // Avatar rides token metadata so every client can render a photo
        // tile when this participant's camera is off (call tiles parse it
        // via parseCallParticipantMetadata in src/lib/calls/callMetadata).
        metadata: JSON.stringify({ avatar_url: req.user.avatar_url || '' }),
        iat: now,
        nbf: now,
        exp: now + 2 * 60 * 60,
        jti: randomUUID(),
        video: {
          room,
          roomJoin: true,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
        },
      };
      const unsigned = `${header}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
      const signature = createHmac('sha256', apiSecret).update(unsigned).digest('base64url');
      const turn = process.env.TURN_URL
        ? {
            urls: [process.env.TURN_URL],
            username: process.env.TURN_USERNAME || '',
            credential: process.env.TURN_PASSWORD || '',
          }
        : null;
      // Link the LiveKit join to the authoritative call session: records the
      // participant and flips ringing→active when a callee joins media.
      if (body.call_id && conversationId) {
        await noteCallMediaJoin(String(body.call_id), req.user.id, conversationId).catch(() => {});
      }
      // Caller starting a DM/group call without a call session (legacy
      // clients): ring the other members' devices via FCM. New clients use
      // /api/calls/start, which owns ringing and sends data-only call pushes.
      if (body.initiator === true && conversationId && !body.call_id && (room.startsWith('dm:') || room.startsWith('gc:'))) {
        try {
          const [memberRows] = await pool.execute(
            'SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id != ?',
            [conversationId, req.user.id],
          );
          const otherIds = memberRows.map((r) => r.user_id).filter(Boolean);
          if (otherIds.length) {
            const [tokRows] = await pool.execute(
              `SELECT token FROM native_push_tokens WHERE user_id IN (${otherIds.map(() => '?').join(',')}) AND enabled = TRUE`,
              otherIds,
            );
            const tokens = tokRows.map((r) => r.token).filter(Boolean);
            if (tokens.length) {
              const callerName = req.user.display_name || req.user.username || 'Someone';
              await deliverFcmJob({
                tokens,
                title: callerName,
                message: body.video === true ? 'Incoming video call…' : 'Incoming voice call…',
                data: {
                  type: 'incoming_call',
                  conversation_id: conversationId,
                  video: body.video === true ? 'true' : 'false',
                  caller_name: callerName,
                },
              });
            }
          }
        } catch { void 0; }
      }
      res.json({ token: `${unsigned}.${signature}`, url: lkUrl, turn });
    } catch {
      res.status(500).json({ error: 'Could not start the call.' });
    }
  });
  // Start a call: creates the authoritative ringing session and pushes a
  // data-only FCM ring to every other member's devices (native incoming-call
  // UI on Android, in-app screen on web/desktop).
  app.post('/api/calls/start', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`calls:${req.user.id}`, 30, 60_000);
      if (limited && !limited.allowed) return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      const conversationId = String(req.body?.conversation_id || '');
      const video = req.body?.video === true;
      if (!/^[0-9a-fA-F-]{36}$/.test(conversationId)) return res.status(400).json({ error: 'Invalid conversation.' });
      const result = await createCallSession({ callerId: req.user.id, conversationId, video });
      if (result.error) return res.status(result.status || 400).json({ error: result.error, call_id: result.callId, state: result.state });
      const caller = {
        display_name: req.user.display_name || req.user.username || 'Someone',
        username: req.user.username || '',
        avatar_url: req.user.avatar_url || '',
      };
      // Awaited, not fire-and-forget: on serverless the invocation freezes
      // after res.json(), which would silently drop the realtime broadcast
      // and the FCM ring — the callee would only see the call after opening
      // the app and re-fetching state.
      await Promise.all([
        publishCallRinging({
          id: result.callId,
          conversation_id: conversationId,
          caller_id: req.user.id,
          video,
          state: 'ringing',
        }),
        ringCallMembers({
          call: { id: result.callId, conversation_id: conversationId, caller_id: req.user.id, video },
          caller,
          apiUrl: process.env.APP_URL || process.env.VITE_APP_URL || 'https://veyra-pink-mu.vercel.app',
        }),
      ]);
      res.json({ call_id: result.callId, room: result.room });
    } catch {
      res.status(500).json({ error: 'Could not start the call.' });
    }
  });
  // Session-authorized call transitions for in-app clients.
  app.post('/api/calls/action', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`calls:${req.user.id}`, 60, 60_000);
      if (limited && !limited.allowed) return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      const callId = String(req.body?.call_id || '');
      const action = String(req.body?.action || '');
      if (!/^[0-9a-fA-F-]{36}$/.test(callId)) return res.status(400).json({ error: 'Invalid call.' });
      const result = await applyCallAction({ callId, userId: req.user.id, action });
      if (result.error) return res.status(result.status || 400).json({ error: result.error, state: result.state });
      res.json({ ok: true, state: result.state });
    } catch {
      res.status(500).json({ error: 'Call action failed.' });
    }
  });
  app.get('/api/calls/state', async (req, res) => {
    try {
      const conversationId = String(req.query.conversation_id || '');
      if (!/^[0-9a-fA-F-]{36}$/.test(conversationId)) return res.status(400).json({ error: 'Invalid conversation.' });
      const call = await getActiveCallForConversation(conversationId, req.user.id);
      res.json({
        call: call ? {
          id: call.id,
          conversation_id: call.conversation_id,
          caller_id: call.caller_id,
          video: !!call.video,
          state: call.state,
          rang_at: call.rang_at,
          answered_at: call.answered_at,
        } : null,
      });
    } catch {
      res.status(500).json({ error: 'Could not load call state.' });
    }
  });
  app.get('/api/calls/history', async (req, res) => {
    try {
      const conversationId = String(req.query.conversation_id || '');
      if (!/^[0-9a-fA-F-]{36}$/.test(conversationId)) return res.status(400).json({ error: 'Invalid conversation.' });
      const before = req.query.before ? String(req.query.before) : null;
      const limit = Number(req.query.limit || 50);
      const result = await getCallHistory(conversationId, req.user.id, { before, limit });
      if (result.error) return res.status(result.status || 400).json({ error: result.error });
      res.json({ calls: result.calls });
    } catch {
      res.status(500).json({ error: 'Could not load call history.' });
    }
  });
  app.get('/api/calls/recents', async (req, res) => {
    try {
      res.json({ calls: await getRecentCallOutcomes(req.user.id) });
    } catch {
      res.status(500).json({ error: 'Could not load recent calls.' });
    }
  });
  // Short-lived per-user action token for native Accept flows that need to
  // hand the call to the app (e.g. "Open" on the ongoing-call notification).
  app.post('/api/calls/native-token', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`calls:${req.user.id}`, 30, 60_000);
      if (limited && !limited.allowed) return res.status(429).json({ error: 'Too many requests.' });
      const callId = String(req.body?.call_id || '');
      const call = await getCallSession(callId);
      if (!call) return res.status(404).json({ error: 'Call not found.' });
      const [member] = await pool.execute(
        'SELECT 1 AS ok FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
        [call.conversation_id, req.user.id],
      );
      if (!member.length) return res.status(403).json({ error: 'Not a member of this conversation.' });
      res.json({ token: signCallAction(callId, req.user.id) });
    } catch {
      res.status(500).json({ error: 'Could not create call token.' });
    }
  });
  app.post('/api/data', async (req, res) => {
    try {
      const limited = await consumeRequestRateLimit(`data:${req.user.id}`, 600, 60_000);
      if (limited && !limited.allowed) {
        return res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      }
      const result = await queryData(req.user.id, req.body);
      const change = changeFromDataRequest(req.body, result);
      if (change && !result.queued) publishAfterResponse([change], req.user.id);
      const response = { ...result };
      delete response.realtimeRows;
      delete response.queued;
      res.json(response);
    }
    catch (error) {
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
  app.get('/api/realtime/ws-ticket', (req, res) => {
    const ticket = issueWsTicket(req.user.id);
    if (!ticket) return res.status(503).json({ error: 'Live updates are not configured.' });
    res.set('Cache-Control', 'no-store').json({ ticket });
  });
  app.get('/api/link-preview', async (req, res) => {
    try {
      const url = String(req.query.url || '');
      if (!url || url.length > 2048) return res.status(400).json({ error: 'A url query parameter is required.' });
      const rl = await consumeRequestRateLimit(`linkprev:${req.user.id}`, 30, 60_000);
      if (!rl.allowed) return res.status(429).json({ error: 'Too many preview requests.' });
      const preview = await getLinkPreview(url);
      res.set('Cache-Control', 'private, max-age=300').json(preview);
    } catch (error) {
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
  app.post('/api/storage/profile-upload-put', async (req, res) => {
    const bucket = req.get('x-upload-bucket');
    const contentType = (req.get('content-type') || 'application/octet-stream').split(';')[0].trim();
    if (!bucketStorageEnabled()) return res.status(503).json({ error: 'Bucket storage is not configured.' });
    if (!['avatars', 'banners'].includes(bucket)) return res.status(400).json({ error: 'Unsupported profile image bucket.' });
    const allowedTypes = bucket === 'banners' ? BANNER_UPLOAD_TYPES : PROFILE_UPLOAD_TYPES;
    if (!allowedTypes.has(contentType)) {
      return res.status(400).json({ error: bucket === 'banners' ? 'Only JPEG, GIF, and MP4/WebM banner media are supported.' : 'Only JPEG and GIF profile images are supported.' });
    }
    const limited = await consumeRequestRateLimit(`profile-upload-put:${req.user.id}`, 60, 60_000);
    if (limited && !limited.allowed) {
      return res.status(429).json({ error: 'Too many uploads. Please slow down and try again.' });
    }
    const body = req.body;
    const size = Buffer.isBuffer(body) ? body.length : 0;
    if (!size || size > MAX_PROFILE_IMAGE_BYTES) {
      return res.status(413).json({ error: 'Maximum file size is 25 MB.' });
    }
    try {
      await bucketEnsureBuckets();
      const path = `${req.user.id}/${bucket === 'avatars' ? 'avatar' : 'banner'}`;
      const uploadUrl = bucketPresignUpload(bucket, path);
      const put = await fetch(uploadUrl, {
        method: 'PUT',
        body,
        headers: { 'Content-Type': contentType },
      });
      if (!put.ok) {
        const errorText = await put.text().catch(() => '');
        console.error('Proxied profile upload failed:', { status: put.status, errorText });
        return res.status(502).json({ error: `Upload failed (${put.status}).` });
      }
      res.json({ publicUrl: bucketObjectUrl(bucket, path) });
    } catch (error) {
      console.error('Proxied profile upload failed:', error);
      res.status(502).json({ error: 'Upload failed.' });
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
      const scopes = [...new Set(validated.map((item) => item.scope))]
        .filter((scope) => scope !== 'global' && scope !== 'announcements');
      const allowedScopes = new Set(['global', 'announcements']);
      for (const scope of scopes) {
        const isMember = await cachedRead(req.user.id, 'conversation_members', { conversation_id: scope }, async () => {
          const [members] = await pool.execute(
            'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
            [scope, req.user.id],
          );
          return members.length > 0;
        });
        if (isMember) allowedScopes.add(scope);
      }
      // Batch requests sign only the items the caller may access — one
      // foreign-scope ref (e.g. forwarded media) must not 403 the whole
      // batch and break every other image on the page.
      const signable = validated.filter((item) => allowedScopes.has(item.scope));
      if (!signable.length) {
        if (batch) return res.json({ urls: {}, expiresIn: 3600 });
        return res.status(403).json({ error: 'You cannot access this conversation media.' });
      }
      if (bucketStorageEnabled()) {
        const bucketSignCacheKey = ({ bucket, path }) =>
          `veyra:v1:sign:bucket:${bucket}:${createHash('sha256').update(path).digest('hex').slice(0, 32)}`;
        const signed = await Promise.all(signable.map(async ({ bucket, path }) => {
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
      const signCacheKey = ({ bucket, path }) =>
        `veyra:v1:sign:${bucket}:${createHash('sha256').update(path).digest('hex').slice(0, 32)}`;
      const signed = await Promise.all(signable.map(async ({ bucket, path }) => {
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
        } catch {  }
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
      provider: typeof gif?.provider === 'string' && gif.provider ? gif.provider.slice(0, 32) : 'giphy',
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
  app.post('/api/queues/deliver', async (req, res) => {
    if (!req.queueWorkerAuthorized) return res.status(403).json({ error: 'Queue worker authorization required.' });
    const { tokens, title, message, data } = req.body || {};
    try {
      const ok = await deliverFcmJob({
        tokens: Array.isArray(tokens) ? tokens.filter((t) => typeof t === 'string' && t).slice(0, 20) : [],
        title: String(title || 'Veyra'),
        message: String(message || ''),
        data: data && typeof data === 'object' ? data : {},
      });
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
