import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createClient } from 'redis';

const redisUrl = String(process.env.REDIS_URL || '').trim();
const inFlight = new Map();
const MAX_IN_FLIGHT = 500;
let client;
let connectPromise;
let keepaliveTimer = null;
let redisDisabledUntil = 0;
let redisFailures = 0;
const REDIS_KEEPALIVE_MS = 60 * 1000;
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

const READ_CACHE_LUA = `
local epoch = redis.call('GET', KEYS[2]) or '0'
local raw = redis.call('GET', KEYS[1])
if not raw then return {epoch, false} end
return {epoch, raw}
`;

const READ_CACHE_MAX_BYTES = 256 * 1024;
const READ_CACHE_GZIP_MIN_BYTES = 2048;
const READ_CACHE_GZIP_PREFIX = 'gz:';
const READ_CACHE_TTL_SECONDS = 5;

function encodeReadCachePayload(serialized) {
  if (Buffer.byteLength(serialized) < READ_CACHE_GZIP_MIN_BYTES) return serialized;
  return READ_CACHE_GZIP_PREFIX + gzipSync(serialized).toString('base64');
}

function decodeReadCachePayload(payload) {
  if (typeof payload !== 'string') return undefined;
  const json = payload.startsWith(READ_CACHE_GZIP_PREFIX)
    ? gunzipSync(Buffer.from(payload.slice(READ_CACHE_GZIP_PREFIX.length), 'base64')).toString('utf8')
    : payload;
  return JSON.parse(json);
}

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
        if (parsed && parsed.e === Number(epoch)) {
          if (typeof parsed.s === 'string') return decodeReadCachePayload(parsed.s);
          if ('v' in parsed) return parsed.v;
        }
      }
    } catch (error) {
      console.warn('Redis read cache failed; using database:', error.message);
      redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
      return operation();
    }

    const value = await operation();
    const serialized = JSON.stringify(value);
    if (serialized && Buffer.byteLength(serialized) <= READ_CACHE_MAX_BYTES) {
      try {
        await redis.set(valueKey, JSON.stringify({ e: Number(epoch), s: encodeReadCachePayload(serialized) }), { EX: READ_CACHE_TTL_SECONDS });
      } catch (error) {
        console.warn('Redis cache write failed; returning database result:', error.message);
        redisDisabledUntil = Math.max(redisDisabledUntil, Date.now() + 2000);
      }
    }
    return value;
  });
}

const RATE_LIMIT_PREFIX = 'veyra:v1:ratelimit:';

const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 or redis.call('PTTL', KEYS[1]) == -1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
return count
`;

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
    await redis.lTrim(EZMSG_FAILED, -1000, -1);
  } catch (redisError) { console.warn('EZMSG failure recording failed:', redisError.message); }
}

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
  const { readPool } = await import('../core/db.mjs');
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

const TRANSIENT_EZMSG_CODES = new Set([
  'ER_LOCK_DEADLOCK',
  'ER_LOCK_WAIT_TIMEOUT',
  'ER_CON_COUNT_ERROR',
  'ER_OUT_OF_RESOURCES',
  'ER_NET_READ_ERROR',
  'ER_NET_WRITE_ERROR',
  'ER_SERVER_SHUTDOWN',
]);
const TRANSIENT_PG_SQLSTATES = /^(?:40001|40P01|53300|57P0[123]|08\d{3})$/;
const TRANSIENT_MESSAGE = /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EPIPE|PROTOCOL_CONNECTION_LOST|ECONNABORTED|pool|timeout|timed out|connect|deadlock|lock wait|too many connections|server has gone away|connection/i;

export function isTransientQueueError(error) {
  const code = String(error?.code || '');
  if (TRANSIENT_EZMSG_CODES.has(code)) return true;
  if (code.startsWith('ER_PG_') && TRANSIENT_PG_SQLSTATES.test(code.slice(6))) return true;
  return TRANSIENT_MESSAGE.test(String(error?.message || '')) || TRANSIENT_MESSAGE.test(code);
}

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

const ROLE_MEM_TTL_MS = 15_000;
const ROLE_MEM_MAX = 10_000;
const roleMemoryCache = new Map();

export async function cachedUserRoles(userId) {
  const mem = roleMemoryCache.get(userId);
  if (mem && mem.until > Date.now()) {
    return mem.roles.super && !mem.roles.admin ? { admin: true, super: true } : mem.roles;
  }
  if (mem) roleMemoryCache.delete(userId);
  const key = `veyra:v1:roles:${userId}`;
  const cached = await redisGetJson(key);
  if (cached && typeof cached.admin === 'boolean' && typeof cached.super === 'boolean') {
    const roles = cached.super && !cached.admin ? { admin: true, super: true } : cached;
    if (roleMemoryCache.size >= ROLE_MEM_MAX) roleMemoryCache.clear();
    roleMemoryCache.set(userId, { roles, until: Date.now() + ROLE_MEM_TTL_MS });
    return roles;
  }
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

export async function warmRedis() {
  if (!redisUrl) return;
  await readyClient();
}

export async function closeRedis() {
  if (client?.isOpen) await client.quit();
}
