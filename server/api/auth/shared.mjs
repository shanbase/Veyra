import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { pool } from '../../core/db.mjs';
import { consumeRateLimit, redisGetJson, redisSetJson, redisDel } from '../../services/redis.mjs';

const scrypt = promisify(scryptCallback);
export const COOKIE = 'veyra_session';
export const SESSION_DAYS = 30;
export const EMAIL_TOKEN_HOURS = 2;
export const APP_URL = (process.env.APP_URL || process.env.VITE_APP_URL || 'http://localhost:8080').replace(/\/$/, '');
const rateBuckets = new Map();

export async function allowRequest(req, res, name, limit = 10, windowMs = 15 * 60 * 1000) {
  const identity = req.ip || req.socket.remoteAddress || 'unknown';
  const shared = await consumeRateLimit(`${name}:${identity}`, limit, windowMs);
  if (shared) {
    if (shared.allowed) return true;
    res.status(429).json({ error: 'Too many attempts. Please wait and try again.' });
    return false;
  }
  const key = `${name}:${identity}`;
  const now = Date.now();
  // Evict expired buckets opportunistically so the map cannot grow forever
  // on long-lived self-hosted instances.
  if (rateBuckets.size > 10000) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (bucket.until <= now) rateBuckets.delete(bucketKey);
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.until <= now) {
    rateBuckets.set(key, { count: 1, until: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) {
    res.status(429).json({ error: 'Too many attempts. Please wait and try again.' });
    return false;
  }
  bucket.count++;
  return true;
}

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
export const cookieValue = (req, name) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((item) => { const index = item.indexOf('='); return index < 0 ? ['', ''] : [item.slice(0, index).trim(), decodeURIComponent(item.slice(index + 1).trim())]; }))[name];
export const randomToken = () => randomBytes(32).toString('base64url');
export const normalizeEmail = (email) => String(email || '').trim().toLowerCase();
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = await scrypt(password, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

export async function passwordMatches(password, stored) {
  const [salt, value] = String(stored).split(':');
  if (!salt || !value) return false;
  const expected = Buffer.from(value, 'hex');
  const actual = await scrypt(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function setSessionCookie(res, token) {
  res.cookie(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: SESSION_DAYS * 86400000 });
}

export function safeReturnTo(value) {
  const candidate = String(value || '/').trim();
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes('\\')) return '/';
  try {
    const parsed = new URL(candidate, APP_URL);
    return parsed.origin === new URL(APP_URL).origin ? `${parsed.pathname}${parsed.search}${parsed.hash}` : '/';
  } catch {
    return '/';
  }
}

export function authRedirect(res, error, returnPath = '/auth') {
  const url = new URL(`${APP_URL}${safeReturnTo(returnPath)}`);
  url.searchParams.set('error', error);
  return res.redirect(302, url.toString());
}

export function timingSafeStringEqual(left, right) {
  const leftBuffer = Buffer.from(String(left || ''));
  const rightBuffer = Buffer.from(String(right || ''));
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export async function foundingMemberBadgeValue(connection) {
  const [rows] = await connection.execute('SELECT COUNT(*) AS total FROM profiles');
  return Number(rows[0]?.total || 0) < 100 ? '["founding_member"]' : null;
}

export async function createSession(userId, res) {
  const token = randomToken();
  await pool.execute(
    'INSERT INTO auth_sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? DAY))',
    [randomUUID(), userId, hashToken(token), SESSION_DAYS],
  );
  setSessionCookie(res, token);
}

const SESS_CACHE_TTL = 60;
const sessCacheKey = (tokenHash) => `veyra:v1:sess:${tokenHash}`;
// In-memory tier in front of Redis: session lookups run on every API call and
// Redis lives in Singapore — a warm lambda paying ~200ms per GET is the
// difference between a fast and a slow p75. 15s bounds how long a revoked
// session can linger on this instance (Redis invalidation still applies to
// every other instance immediately).
const SESS_MEM_TTL_MS = 15_000;
const SESS_MEM_MAX = 10_000;
const sessionMemoryCache = new Map(); // tokenHash -> { row, until }

function memorySession(tokenHash) {
  const hit = sessionMemoryCache.get(tokenHash);
  if (!hit) return null;
  if (hit.until <= Date.now()) {
    sessionMemoryCache.delete(tokenHash);
    return null;
  }
  return hit.row;
}

function rememberSession(tokenHash, row) {
  if (sessionMemoryCache.size >= SESS_MEM_MAX) sessionMemoryCache.clear();
  const sessionMs = new Date(row.expires_at).getTime() - Date.now();
  sessionMemoryCache.set(tokenHash, {
    row,
    until: Date.now() + Math.min(SESS_MEM_TTL_MS, Math.max(1000, sessionMs)),
  });
}

async function cacheSessionRow(tokenHash, row) {
  rememberSession(tokenHash, row);
  const expiresMs = new Date(row.expires_at).getTime();
  const ttl = Math.min(SESS_CACHE_TTL, Math.max(1, Math.floor((expiresMs - Date.now()) / 1000)));
  await redisSetJson(sessCacheKey(tokenHash), row, ttl);
}

export async function invalidateSessionHashes(...tokenHashes) {
  const hashes = [...new Set(tokenHashes.filter(Boolean))];
  for (const hash of hashes) sessionMemoryCache.delete(hash);
  if (hashes.length) await redisDel(...hashes.map(sessCacheKey));
}

export function requestSessionToken(req) {
  const authorization = String(req.headers.authorization || '');
  return authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : cookieValue(req, COOKIE);
}

export async function authenticateRequest(req, res, next) {
  const token = requestSessionToken(req);
  if (!token) return res.status(401).json({ error: 'Authentication required.' });
  const tokenHash = hashToken(token);
  try {
    // Session lookups run on every API call; cache them briefly — first in
    // process memory, then Redis. Revocation paths delete both, so a revoked
    // session dies within SESS_MEM_TTL_MS on this instance and immediately
    // everywhere else.
    const memoryHit = memorySession(tokenHash);
    if (memoryHit && new Date(memoryHit.expires_at).getTime() > Date.now()) {
      req.user = { ...memoryHit, user_metadata: { username: memoryHit.username, display_name: memoryHit.display_name } };
      return next();
    }
    const cached = await redisGetJson(sessCacheKey(tokenHash));
    if (cached && new Date(cached.expires_at).getTime() > Date.now()) {
      rememberSession(tokenHash, cached);
      req.user = { ...cached, user_metadata: { username: cached.username, display_name: cached.display_name } };
      return next();
    }
    const [rows] = await pool.execute(
      `SELECT u.id, u.email, u.email_verified_at, p.username, p.display_name, p.avatar_url, s.expires_at
       FROM auth_sessions s JOIN auth_users u ON u.id = s.user_id
       JOIN profiles p ON p.id = u.id
       WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP(3) AND u.email_verified_at IS NOT NULL LIMIT 1`,
      [tokenHash],
    );
    if (!rows.length) return res.status(401).json({ error: 'Invalid or expired session.' });
    await cacheSessionRow(tokenHash, rows[0]);
    req.user = { ...rows[0], user_metadata: { username: rows[0].username, display_name: rows[0].display_name } };
    next();
  } catch (error) { next(error); }
}
