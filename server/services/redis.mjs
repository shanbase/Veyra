import { createHash } from 'node:crypto';
import { createClient } from 'redis';

const redisUrl = String(process.env.REDIS_URL || '').trim();
const inFlight = new Map();
const MAX_IN_FLIGHT = 500;
let client;
let connectPromise;
let keepaliveTimer = null;
let redisDisabledUntil = 0;
let redisFailures = 0;
// Managed Redis/Valkey instances can be suspended for idleness; a tiny PING
// every minute keeps the connection warm even when no user traffic flows.
const REDIS_KEEPALIVE_MS = 60 * 1000;
// After REDIS_FAILURE_THRESHOLD consecutive connect failures Redis is turned
// off completely for REDIS_DISABLE_MS — callers use their database fallbacks
// instead of every request paying a connect timeout. Once the cooldown ends
// the next caller gets a fresh set of attempts.
const REDIS_FAILURE_THRESHOLD = 3;
const REDIS_DISABLE_MS = 5 * 60 * 1000;

function noteRedisConnectFailure(error) {
  redisFailures += 1;
  if (redisFailures >= REDIS_FAILURE_THRESHOLD) {
    redisFailures = 0;
    redisDisabledUntil = Date.now() + REDIS_DISABLE_MS;
    console.warn(`Redis disabled for ${Math.round(REDIS_DISABLE_MS / 60000)} minutes after ${REDIS_FAILURE_THRESHOLD} consecutive connection failures:`, error?.message || error);
    return;
  }
  redisDisabledUntil = Date.now() + 5000;
  console.warn('Redis connection failed; using database fallback:', error?.message || error);
}

function getClient() {
  if (!redisUrl || Date.now() < redisDisabledUntil) return null;
  if (!client) {
    client = createClient({
      url: redisUrl,
      socket: {
        connectTimeout: 1500,
        reconnectStrategy: (retries) => (retries > 2 ? false : Math.min(250 * 2 ** retries, 1000)),
      },
    });
    client.on('error', (error) => console.warn('Redis unavailable; using database fallback:', error.message));
    client.on('end', () => { redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000); });
    if (!keepaliveTimer) {
      keepaliveTimer = setInterval(() => {
        // readyClient() also re-attempts a connect once the disable cooldown
        // expires, so Redis comes back on its own even with no user traffic.
        readyClient().then((ready) => ready?.ping().catch(() => {})).catch(() => {});
      }, REDIS_KEEPALIVE_MS);
      keepaliveTimer.unref?.();
    }
  }
  return client;
}

async function readyClient() {
  const current = getClient();
  if (!current) return null;
  if (current.isReady) {
    redisFailures = 0;
    return current;
  }
  if (!connectPromise) {
    connectPromise = current.connect()
      .then((connected) => { redisFailures = 0; return connected; })
      .catch((error) => {
        noteRedisConnectFailure(error);
        return null;
      })
      .finally(() => { connectPromise = undefined; });
  }
  return connectPromise;
}

const digest = (value) => createHash('sha256').update(value).digest('hex');

export async function coalesce(key, operation) {
  const existing = inFlight.get(key);
  if (existing) return existing;
  if (inFlight.size >= MAX_IN_FLIGHT) inFlight.delete(inFlight.keys().next().value);
  const pending = Promise.resolve().then(operation).finally(() => inFlight.delete(key));
  inFlight.set(key, pending);
  return pending;
}

// Single-roundtrip read: fetch the epoch and the cached envelope together,
// then validate the embedded epoch client-side. The envelope stores
// { e: <epoch at write time>, v: <value> } under an epoch-agnostic key, so a
// table invalidation (epoch INCR) instantly orphans every entry without a
// second GET. Saves one full Redis round trip per cached select.
const READ_CACHE_LUA = `
local epoch = redis.call('GET', KEYS[2]) or '0'
local raw = redis.call('GET', KEYS[1])
if not raw then return {epoch, false} end
return {epoch, raw}
`;

export async function cachedRead(userId, table, payload, operation) {
  const requestKey = digest(JSON.stringify([userId, table, payload]));
  return coalesce(requestKey, async () => {
    const redis = await readyClient();
    if (!redis) return operation();
    const epochKey = `veyra:v1:epoch:${table}`;
    const valueKey = `veyra:v1:read:${table}:${requestKey}`;
    let epoch = '0';
    try {
      const [rawEpoch, raw] = await redis.eval(READ_CACHE_LUA, {
        keys: [valueKey, epochKey],
        arguments: [],
      });
      epoch = String(rawEpoch ?? '0');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.e === Number(epoch)) return parsed.v;
      }
    } catch (error) {
      console.warn('Redis read cache failed; using database:', error.message);
      redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
      return operation();
    }

    // Keep database failures outside the Redis fallback catch so a failed
    // database query is never accidentally issued a second time.
    const value = await operation();
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized) <= 256 * 1024) {
      try {
        // Embed the epoch captured BEFORE the query ran: if a write bumped
        // the epoch while operation() executed, this entry is born stale and
        // simply never matches — same guarantee the old epoch-scoped key had.
        await redis.set(valueKey, JSON.stringify({ e: Number(epoch), v: value }), { EX: 5 });
      } catch (error) {
        console.warn('Redis cache write failed; returning database result:', error.message);
        redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
      }
    }
    return value;
  });
}

const RATE_LIMIT_PREFIX = 'veyra:v1:ratelimit:';

// Atomic INCR+PEXPIRE: a crash between separate commands could leave a
// counter with no TTL (permanent lockout), and legacy no-TTL keys are
// healed on the next hit. EVAL keeps it to a single roundtrip.
const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 or redis.call('PTTL', KEYS[1]) == -1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return count
`;

// Fixed-window rate limit backed by Redis so limits hold across serverless
// instances and restarts. Returns null when Redis is unavailable so callers
// can fall back to their local in-memory limiter.
export async function consumeRateLimit(key, limit, windowMs) {
  const redis = await readyClient();
  if (!redis) return null;
  try {
    const fullKey = `${RATE_LIMIT_PREFIX}${key}`;
    const count = await redis.sendCommand(['EVAL', RATE_LIMIT_LUA, '1', fullKey, String(windowMs)]);
    return { allowed: count <= limit, count, limit };
  } catch (error) {
    console.warn('Redis rate limit failed; caller should use its fallback:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return null;
  }
}

const REALTIME_STREAM = 'veyra:v1:realtime-outbox';

// Durable realtime stream: the API XADDs each publish batch here so WS relays
// can consume via a Redis consumer group (at-least-once, survives restarts).
// The legacy pub/sub channel stays for older relay versions during rollout.
export const REALTIME_EVENTS_STREAM = 'veyra:v1:realtime:events';
export const REALTIME_EVENTS_STREAM_MAXLEN = 100_000;

export async function enqueueRealtimeBatch(messages) {
  const redis = await readyClient();
  if (!redis) return null;
  try {
    return await redis.sendCommand([
      'XADD', REALTIME_STREAM, 'MAXLEN', '~', '10000', '*', 'batch', JSON.stringify(messages),
    ]);
  } catch (error) {
    console.warn('Redis realtime queue unavailable; broadcasting directly:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return null;
  }
}

export async function pendingRealtimeBatches(limit = 20) {
  const redis = await readyClient();
  if (!redis) return [];
  try {
    const entries = await redis.xRange(REALTIME_STREAM, '-', '+', { COUNT: limit });
    return entries.map(({ id, message }) => ({
      id,
      messages: JSON.parse(message.batch || '[]'),
    }));
  } catch (error) {
    console.warn('Redis realtime queue read failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return [];
  }
}

export async function acknowledgeRealtimeBatch(id) {
  const redis = await readyClient();
  if (!redis) return;
  try { await redis.xDel(REALTIME_STREAM, id); }
  catch (error) { console.warn('Redis realtime acknowledgement failed:', error.message); }
}

// Generic JSON helpers for small auxiliary caches (schema metadata, admin
// flags, member lists, signed URLs, sessions). Every helper degrades to a
// no-op/null when Redis is unavailable so callers always have a DB fallback.
export async function redisGetJson(key) {
  const redis = await readyClient();
  if (!redis) return null;
  try {
    const raw = await redis.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.warn('Redis get failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return null;
  }
}

export async function redisSetJson(key, value, ttlSeconds) {
  const redis = await readyClient();
  if (!redis) return;
  try { await redis.set(key, JSON.stringify(value), { EX: ttlSeconds }); }
  catch (error) {
    console.warn('Redis set failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
  }
}

export async function redisDeletePattern(pattern) {
  const redis = await readyClient();
  if (!redis) return 0;
  try {
    let deleted = 0;
    // scanIterator yields batches of keys (arrays) in redis v6.
    for await (const batch of redis.scanIterator({ MATCH: pattern, COUNT: 500 })) {
      for (const key of batch) {
        await redis.sendCommand(['DEL', key]);
        deleted += 1;
      }
    }
    return deleted;
  } catch (error) {
    console.warn('Redis pattern delete failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return 0;
  }
}

export async function redisDel(...keys) {
  const redis = await readyClient();
  if (!redis || !keys.length) return;
  try { await redis.del(keys); }
  catch (error) {
    console.warn('Redis delete failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
  }
}

// EZMSG write-behind queue (REDIS_EZMSG=true only): message inserts are
// LPUSHed here and a drain worker persists them to MariaDB. LPUSH + RPOPLPUSH
// makes the list FIFO — the tail is always the oldest pending item. Items move
// through a processing list so a crash mid-drain does not silently drop
// messages — ezmsgRecover() returns them to the queue on the next drain.
// Transiently failing items are parked in a delayed-retry sorted set and moved
// back onto the queue once their backoff expires; permanently failing items go
// to the dead-letter list.
const EZMSG_QUEUE = 'veyra:v1:ezmsg:queue';
const EZMSG_PROCESSING = 'veyra:v1:ezmsg:processing';
const EZMSG_FAILED = 'veyra:v1:ezmsg:failed';
const EZMSG_RETRY = 'veyra:v1:ezmsg:retry';

export async function ezmsgPush(item) {
  const redis = await readyClient();
  if (!redis) return false;
  try {
    await redis.lPush(EZMSG_QUEUE, JSON.stringify(item));
    return true;
  } catch (error) {
    console.warn('EZMSG enqueue failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return false;
  }
}

export async function ezmsgPop() {
  const redis = await readyClient();
  if (!redis) return null;
  try { return await redis.sendCommand(['RPOPLPUSH', EZMSG_QUEUE, EZMSG_PROCESSING]); }
  catch (error) {
    console.warn('EZMSG dequeue failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return null;
  }
}

export async function ezmsgAck(raw) {
  const redis = await readyClient();
  if (!redis || !raw) return;
  try { await redis.lRem(EZMSG_PROCESSING, 1, raw); }
  catch (error) { console.warn('EZMSG acknowledge failed:', error.message); }
}

export async function ezmsgRecover() {
  const redis = await readyClient();
  if (!redis) return;
  try {
    const items = await redis.lRange(EZMSG_PROCESSING, 0, -1);
    if (!items.length) return;
    await redis.rPush(EZMSG_QUEUE, items);
    await redis.del(EZMSG_PROCESSING);
  } catch (error) { console.warn('EZMSG recovery failed:', error.message); }
}

export async function ezmsgPending(limit = 500) {
  const redis = await readyClient();
  if (!redis) return [];
  try {
    const items = await redis.lRange(EZMSG_QUEUE, 0, Math.max(0, limit - 1));
    return items
      .map((raw) => { try { return JSON.parse(raw); } catch { return null; } })
      .filter(Boolean);
  } catch (error) {
    console.warn('EZMSG pending scan failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return [];
  }
}

export async function ezmsgMarkFailed(item, error) {
  const redis = await readyClient();
  if (!redis) return;
  try {
    await redis.rPush(EZMSG_FAILED, JSON.stringify({
      item,
      error: String(error?.message || error),
      at: new Date().toISOString(),
    }));
    // Cap the dead-letter list so a sustained drain failure cannot grow it
    // without bound — keep the newest 1000 entries.
    await redis.lTrim(EZMSG_FAILED, -1000, -1);
  } catch (redisError) { console.warn('EZMSG failure recording failed:', redisError.message); }
}

// Delayed retries live in a sorted set scored by `notBefore` (epoch ms). The
// drain moves due members back onto the queue tail — the pop side — so retried
// (older) messages persist before anything enqueued after them. The Lua script
// keeps ZREM+RPUSH atomic; iterating members newest-due-first means the
// oldest-due item lands at the tail and drains first.
const EZMSG_MOVE_DUE_LUA = `
local members = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, tonumber(ARGV[2]))
for i = #members, 1, -1 do
  redis.call('ZREM', KEYS[1], members[i])
  redis.call('RPUSH', KEYS[2], members[i])
end
return #members
`;

export async function ezmsgScheduleRetry(item) {
  const redis = await readyClient();
  if (!redis) return false;
  try {
    await redis.zAdd(EZMSG_RETRY, { score: Number(item.notBefore) || Date.now(), value: JSON.stringify(item) });
    return true;
  } catch (error) {
    console.warn('EZMSG retry scheduling failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return false;
  }
}

export async function ezmsgMoveDueRetries(limit = 200) {
  const redis = await readyClient();
  if (!redis) return 0;
  try {
    return await redis.sendCommand(['EVAL', EZMSG_MOVE_DUE_LUA, '2', EZMSG_RETRY, EZMSG_QUEUE, String(Date.now()), String(limit)]);
  } catch (error) {
    console.warn('EZMSG retry move failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    return 0;
  }
}

// --- Sidebar unread counts ---------------------------------------------------
// Per-user hash `veyra:v1:unread:<userId>` mapping conversation_id -> count of
// messages from others with read_at IS NULL (same predicate the SQL COUNT
// subqueries used). `_ready` marks a fully materialized map; hashes created
// by increments alone lack it and trigger a recompute on next read.
// Bumps are best-effort: drift self-heals on the 5-minute TTL recompute.
const UNREAD_TTL_SECONDS = 300;
const UNREAD_BUMP_LUA = `
local ttl = tonumber(ARGV[1])
local conv = ARGV[2]
for i = 3, #ARGV do
  local k = 'veyra:v1:unread:' .. ARGV[i]
  if redis.call('HEXISTS', k, '_ready') == 1 then
    redis.call('HINCRBY', k, conv, 1)
    redis.call('EXPIRE', k, ttl)
  end
end
return 1
`;

// Keys are built inside Lua (standalone Redis/Valkey — not cluster-safe,
// which matches this deployment's single-node Redis).
export async function bumpUnreadCounts(memberIds, conversationId) {
  const redis = await readyClient();
  if (!redis || !conversationId) return;
  const ids = [...new Set((memberIds || []).filter(Boolean))].slice(0, 500);
  if (!ids.length) return;
  try {
    await redis.sendCommand(['EVAL', UNREAD_BUMP_LUA, '0', String(UNREAD_TTL_SECONDS), String(conversationId), ...ids]);
  } catch (error) {
    console.warn('Unread count bump failed:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
  }
}

export async function invalidateUnreadCounts(...userIds) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length) await redisDel(...ids.map((id) => `veyra:v1:unread:${id}`));
}

async function computeUnreadCounts(userId, conversationIds = null) {
  // Lazy import: keeps scripts/tests that only need Redis helpers off the DB pool.
  // readPool routes the GROUP BY scan to a replica like the list queries do.
  const { readPool } = await import('../core/db.mjs');
  // Scoped variant: channel lists only need their own ids — one bounded
  // GROUP BY instead of scanning every conversation the user belongs to.
  const scopeSql = Array.isArray(conversationIds) && conversationIds.length
    ? ` AND m.conversation_id IN (${conversationIds.map(() => '?').join(',')})`
    : '';
  const args = Array.isArray(conversationIds) && conversationIds.length
    ? [userId, userId, ...conversationIds]
    : [userId, userId];
  const [rows] = await readPool().execute(
    `SELECT m.conversation_id AS cid, COUNT(*) AS n
     FROM messages m
     JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
     WHERE cm.user_id = ? AND m.sender_id <> ? AND m.read_at IS NULL${scopeSql}
     GROUP BY m.conversation_id`,
    args,
  );
  const counts = {};
  for (const row of rows) counts[String(row.cid)] = Number(row.n) || 0;
  return counts;
}

// Returns { conversationId: unreadCount } — from Redis when warm, otherwise a
// single GROUP BY query (still far cheaper than per-conversation COUNTs).
// With conversationIds, only those channels are counted (scoped GROUP BY) and
// the full-user cache is neither read nor written — used by channel lists.
export async function getUnreadCounts(userId, conversationIds = null) {
  if (Array.isArray(conversationIds) && conversationIds.length) {
    return computeUnreadCounts(userId, conversationIds).catch(() => ({}));
  }
  const redis = await readyClient();
  if (redis) {
    const key = `veyra:v1:unread:${userId}`;
    try {
      const raw = await redis.hGetAll(key);
      if (raw && raw._ready) {
        const counts = {};
        for (const [field, value] of Object.entries(raw)) {
          if (field !== '_ready') counts[field] = Number(value) || 0;
        }
        return counts;
      }
      const counts = await computeUnreadCounts(userId);
      try {
        await redis.hSet(key, { ...counts, _ready: '1' });
        await redis.expire(key, UNREAD_TTL_SECONDS);
      } catch (error) {
        console.warn('Unread count cache write failed:', error.message);
      }
      return counts;
    } catch (error) {
      console.warn('Unread count cache read failed; using database:', error.message);
      redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
    }
  }
  return computeUnreadCounts(userId);
}

export async function ezmsgStats() {
  const redis = await readyClient();
  if (!redis) return null;
  try {
    const [pending, processing, retrying, failed] = await Promise.all([
      redis.lLen(EZMSG_QUEUE),
      redis.lLen(EZMSG_PROCESSING),
      redis.zCard(EZMSG_RETRY),
      redis.lLen(EZMSG_FAILED),
    ]);
    return { pending, processing, retrying, failed };
  } catch (error) {
    console.warn('EZMSG stats failed:', error.message);
    return null;
  }
}

// Drain error classification: transient failures (connection loss, deadlocks,
// pool exhaustion, timeouts) are retried with backoff; everything else —
// constraint violations, bad payloads, unknown tables — dead-letters
// immediately. ER_DUP_ENTRY is handled separately by the idempotent insert.
const TRANSIENT_EZMSG_CODES = new Set([
  'ER_LOCK_DEADLOCK',
  'ER_LOCK_WAIT_TIMEOUT',
  'ER_CON_COUNT_ERROR',
  'ER_OUT_OF_RESOURCES',
  'ER_NET_READ_ERROR',
  'ER_NET_WRITE_ERROR',
  'ER_SERVER_SHUTDOWN',
]);
// PostgreSQL SQLSTATEs that normalizePgError leaves as ER_PG_*: serialization
// failures, deadlocks, too-many-connections, admin shutdown, connection errors.
const TRANSIENT_PG_SQLSTATES = /^(?:40001|40P01|53300|57P0[123]|08\d{3})$/;
const TRANSIENT_MESSAGE = /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EPIPE|PROTOCOL_CONNECTION_LOST|ECONNABORTED|pool|timeout|timed out|connect|deadlock|lock wait|too many connections|server has gone away|connection/i;

export function isTransientQueueError(error) {
  const code = String(error?.code || '');
  if (TRANSIENT_EZMSG_CODES.has(code)) return true;
  if (code.startsWith('ER_PG_') && TRANSIENT_PG_SQLSTATES.test(code.slice(6))) return true;
  return TRANSIENT_MESSAGE.test(String(error?.message || '')) || TRANSIENT_MESSAGE.test(code);
}

// Short TTL: role changes are security-sensitive, so out-of-band edits
// (direct SQL, another admin path) propagate within a minute even if the
// explicit invalidation on user_roles writes is somehow bypassed.
const ROLE_TTL_SECONDS = 60;

export function normalizeUserRoles(rows) {
  const roles = { admin: false, super: false };
  for (const row of rows || []) {
    if (row.role === 'admin') roles.admin = true;
    if (row.role === 'super_admin') {
      roles.admin = true;
      roles.super = true;
    }
  }
  return roles;
}

// Admin/super-admin flags are read on nearly every API request. Cache them
// per user; writes to user_roles invalidate the specific users' keys (see
// invalidateUserRole) so changes propagate immediately.
// In-memory tier: policy() calls this on every /api/data request and Redis is
// remote — a warm lambda skipping the GET saves a full round trip. 15s bounds
// cross-instance revocation lag; invalidateUserRole clears this instance's
// copy immediately.
const ROLE_MEM_TTL_MS = 15_000;
const ROLE_MEM_MAX = 10_000;
const roleMemoryCache = new Map(); // userId -> { roles, until }

export async function cachedUserRoles(userId) {
  const mem = roleMemoryCache.get(userId);
  if (mem && mem.until > Date.now()) {
    return mem.roles.super && !mem.roles.admin ? { admin: true, super: true } : mem.roles;
  }
  if (mem) roleMemoryCache.delete(userId);
  const key = `veyra:v1:roles:${userId}`;
  const cached = await redisGetJson(key);
  if (cached && typeof cached.admin === 'boolean' && typeof cached.super === 'boolean') {
    // Entries cached before super_admin implied admin still have admin=false.
    const roles = cached.super && !cached.admin ? { admin: true, super: true } : cached;
    if (roleMemoryCache.size >= ROLE_MEM_MAX) roleMemoryCache.clear();
    roleMemoryCache.set(userId, { roles, until: Date.now() + ROLE_MEM_TTL_MS });
    return roles;
  }
  // Lazy import: pulling db.mjs in at module load would keep scripts/tests
  // that only need Redis helpers alive on an open DB pool.
  const { pool } = await import('../core/db.mjs');
  const [rows] = await pool.execute('SELECT role FROM user_roles WHERE user_id = ?', [userId]);
  const roles = normalizeUserRoles(rows);
  await redisSetJson(key, roles, ROLE_TTL_SECONDS);
  if (roleMemoryCache.size >= ROLE_MEM_MAX) roleMemoryCache.clear();
  roleMemoryCache.set(userId, { roles, until: Date.now() + ROLE_MEM_TTL_MS });
  return roles;
}

export async function invalidateUserRole(...userIds) {
  const ids = [...new Set(userIds.filter(Boolean))];
  for (const id of ids) roleMemoryCache.delete(id);
  if (ids.length) await redisDel(...ids.map((id) => `veyra:v1:roles:${id}`));
}

export async function invalidateReadCache(table) {
  const redis = await readyClient();
  if (!redis) return;
  const affectedTables = table === 'conversation_members'
    ? ['conversation_members', 'messages', 'conversations']
    : table === 'user_roles'
      ? ['user_roles', 'messages', 'conversations', 'profiles', 'global_messages', 'announcement_messages']
      : [table];
  try {
    await Promise.all(affectedTables.map((affected) => redis.incr(`veyra:v1:epoch:${affected}`)));
  } catch (error) {
    console.warn('Redis cache invalidation failed; short cache TTL remains:', error.message);
    redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
  }
}

// Eagerly create the client and start the keepalive so a managed Redis that
// suspends idle instances stays warm even before the first user request.
export async function warmRedis() {
  if (!redisUrl) return;
  await readyClient();
}

export async function closeRedis() {
  if (client?.isOpen) await client.quit();
}
