import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';

dotenv.config({ path: ['.env.local', '.env'] });

// Database dialect selection. MariaDB stays the default; setting
// USE_MARIADB=false switches the whole API to PostgreSQL (plain TCP, no TLS —
// see docs/postgres.md). Every query in server/ is written against a small
// mysql2-compatible surface, so both drivers are normalized to the same
// `pool.query` / `pool.execute` / `pool.getConnection` contract and SQL is
// translated to PostgreSQL syntax at this single boundary.
export const dialect = String(process.env.USE_MARIADB ?? 'true').trim().toLowerCase() === 'false'
  ? 'postgres'
  : 'mariadb';
export const isPostgres = dialect === 'postgres';

const configuredPoolSize = Number(
  isPostgres
    ? process.env.POSTGRES_POOL_SIZE || process.env.MARIADB_POOL_SIZE || 1
    : process.env.MARIADB_POOL_SIZE || process.env.POSTGRES_POOL_SIZE || 1,
);
// Serverless hosts create multiple warm instances. Keep each instance's
// connection footprint deliberately small for managed-database connection caps.
const connectionLimit = Number.isFinite(configuredPoolSize)
  ? Math.min(Math.max(Math.floor(configuredPoolSize), 1), 2)
  : 1;

// ---------------------------------------------------------------------------
// PostgreSQL support
// ---------------------------------------------------------------------------

// node-postgres returns int8/bigint, timestamps, and dates as JS types that
// do not match what mysql2 produces for the same columns. Normalize them so
// API responses stay identical across dialects:
//   int8        -> number        (mysql2 returns numbers for COUNT(*) etc.)
//   timestamp   -> 'YYYY-MM-DD HH:MM:SS.mmm' string (mysql2 DATETIME behavior)
//   timestamptz -> raw string
//   date        -> 'YYYY-MM-DD' string
if (isPostgres) {
  pg.types.setTypeParser(20, (value) => (value === null ? null : Number(value)));
  pg.types.setTypeParser(1114, (value) => value);
  pg.types.setTypeParser(1184, (value) => value);
  pg.types.setTypeParser(1082, (value) => value);
}

// Columns declared BOOLEAN in database/schema.postgres.sql. The API compares
// them against 0/1 literals in a few places; these are rewritten to FALSE/TRUE.
const BOOLEAN_COLUMNS = [
  'allow_friend_requests', 'announcement_custom_enabled', 'dm_custom_enabled',
  'enabled', 'global_custom_enabled', 'is_group', 'is_pinned',
  'multiple_choice', 'username_set',
];

// Conflict targets for `ON DUPLICATE KEY UPDATE` -> `ON CONFLICT ... DO UPDATE`.
// Keyed by table name; covers every unique constraint in schema.postgres.sql.
const UPSERT_CONFLICT = {
  admin_logs: 'id',
  announcement_messages: 'id',
  auth_email_tokens: 'token_hash',
  auth_identities: 'provider, provider_user_id',
  auth_native_codes: 'code_hash',
  auth_sessions: 'token_hash',
  auth_users: 'email',
  blocked_users: 'blocker_id, blocked_id',
  conversation_members: 'conversation_id, user_id',
  conversations: 'id',
  friend_requests: 'sender_id, receiver_id',
  gif_favorites: 'user_id, gif_id',
  global_messages: 'id',
  message_reactions: 'message_id, user_id, emoji',
  messages: 'id',
  native_push_tokens: 'id',
  notification_digest_state: 'user_id, channel_key',
  notification_preferences: 'user_id',
  pinned_conversations: 'user_id, conversation_id',
  poll_options: 'id',
  poll_votes: 'poll_id, option_id, user_id',
  polls: 'id',
  profiles: 'id',
  user_roles: 'user_id, role',
};

const INTERVAL_UNITS = {
  SECOND: 'secs',
  MINUTE: 'mins',
  HOUR: 'hours',
  DAY: 'days',
  WEEK: 'weeks',
  MONTH: 'months',
  YEAR: 'years',
};

function intervalFn(unit, expr) {
  const arg = INTERVAL_UNITS[String(unit).toUpperCase()] || 'secs';
  return `make_interval(${arg} => ${expr})`;
}

// Rewrites the small set of MySQL-only syntax used across server/ into
// PostgreSQL. Runs before `?` -> `$n` binding; `?` placeholders are preserved.
// Exported for unit tests.
export function translateSql(sql) {
  let out = sql;

  // INSERT IGNORE -> INSERT ... ON CONFLICT DO NOTHING (appended at the end).
  const isInsertIgnore = /\bINSERT\s+IGNORE\s+INTO\b/i.test(out);
  out = out.replace(/\bINSERT\s+IGNORE\s+INTO\b/gi, 'INSERT INTO');

  // ON DUPLICATE KEY UPDATE col = VALUES(col), ... -> ON CONFLICT ... DO UPDATE.
  out = out.replace(/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b([\s\S]*)$/i, (_match, tail) => {
    const table = /\bINSERT\s+INTO\s+[`"]?(\w+)[`"]?/i.exec(out)?.[1];
    const conflict = table ? UPSERT_CONFLICT[table] : null;
    if (!conflict) throw new Error(`No PostgreSQL upsert conflict target for table "${table || 'unknown'}".`);
    const assignments = tail.split(',').map((part) => {
      const valuesRef = part.match(/^\s*[`"]?(\w+)[`"]?\s*=\s*VALUES\(\s*[`"]?(\w+)[`"]?\s*\)\s*$/i);
      if (valuesRef) return `"${valuesRef[1]}" = EXCLUDED."${valuesRef[2]}"`;
      const bare = part.match(/^\s*[`"]?(\w+)[`"]?\s*=\s*(.+?)\s*$/);
      if (bare) return `"${bare[1]}" = ${bare[2]}`;
      throw new Error(`Unsupported upsert assignment: ${part.trim()}`);
    });
    return `ON CONFLICT (${conflict}) DO UPDATE SET ${assignments.join(', ')}`;
  });

  // DATE_ADD(expr, INTERVAL x UNIT) / DATE_SUB(expr, INTERVAL x UNIT)
  for (const [fn, sign] of [['DATE_ADD', '+'], ['DATE_SUB', '-']]) {
    const pattern = new RegExp(`\\b${fn}\\(\\s*([^,]+?)\\s*,\\s*INTERVAL\\s+(.+?)\\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|YEAR)s?\\s*\\)`, 'gi');
    out = out.replace(pattern, (_m, expr, amount, unit) => `(${expr.trim()} ${sign} ${intervalFn(unit, amount.trim())})`);
  }

  // Standalone INTERVAL x UNIT (e.g. `NOW() - INTERVAL 1 DAY`).
  out = out.replace(/\bINTERVAL\s+([?$][\w.]*|\d+(?:\.\d+)?|[a-zA-Z_]\w*)\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|YEAR)s?\b/gi,
    (_m, amount, unit) => intervalFn(unit, amount));

  // Temporal functions -> NOW() (session timezone is pinned to UTC).
  out = out.replace(/\bUTC_TIMESTAMP\s*\(\s*\d*\s*\)/gi, 'NOW()');
  out = out.replace(/\bCURRENT_TIMESTAMP\s*\(\s*\d*\s*\)/gi, 'NOW()');
  out = out.replace(/\bCURRENT_DATE\s*\(\s*\)/gi, 'CURRENT_DATE');
  out = out.replace(/\bDATE\s*\(([^()]*)\)/g, '($1)::date');

  // MySQL JSON helpers -> PostgreSQL jsonb equivalents (same arg shape).
  out = out.replace(/\bJSON_ARRAYAGG\s*\(/gi, 'JSONB_AGG(');
  out = out.replace(/\bJSON_OBJECT\s*\(/gi, 'JSONB_BUILD_OBJECT(');

  // Boolean column comparisons written as = 0 / = 1.
  for (const column of BOOLEAN_COLUMNS) {
    out = out.replace(new RegExp(`\\b${column}\\s*=\\s*0\\b`, 'g'), `${column} = FALSE`);
    out = out.replace(new RegExp(`\\b${column}\\s*=\\s*1\\b`, 'g'), `${column} = TRUE`);
  }

  // MySQL identifier quoting -> ANSI double quotes.
  out = out.replace(/`([^`]+)`/g, '"$1"');

  if (isInsertIgnore) out += ' ON CONFLICT DO NOTHING';
  return out;
}

// Replaces `?` placeholders with $1..$n, skipping string literals and comments.
// Exported for unit tests.
export function bindParams(sql) {
  let index = 0;
  let out = '';
  let quote = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (sql[i + 1] === quote) { out += sql[++i]; } else quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; out += ch; continue; }
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end < 0 ? sql.length : end;
      out += sql.slice(i, stop);
      i = stop - 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end < 0 ? sql.length : end + 2;
      out += sql.slice(i, stop);
      i = stop - 1;
      continue;
    }
    if (ch === '?') { out += `$${++index}`; continue; }
    out += ch;
  }
  return out;
}

const SHOW_COLUMNS = /^\s*SHOW\s+COLUMNS\s+FROM\s+[`"]?(\w+)[`"]?\s*$/i;

async function showColumnsPg(client, table) {
  const { rows } = await client.query(
    `SELECT column_name AS "Field", data_type AS "Type"
     FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = $1
     ORDER BY ordinal_position`,
    [table],
  );
  return rows;
}

function shapeResult(result) {
  // pg returns an array of results for multi-statement simple queries.
  const res = Array.isArray(result) ? result[result.length - 1] : result;
  if (!res || typeof res !== 'object') return [[], undefined];
  const command = String(res.command || '').toUpperCase();
  if (command === 'SELECT' || command === 'SHOW') return [res.rows || [], res.fields];
  // mysql2 returns a ResultSetHeader for writes; mimic affectedRows/insertId.
  const affected = res.rowCount ?? (res.rows ? res.rows.length : 0);
  return [{ affectedRows: affected, changedRows: affected, insertId: null }, res.fields];
}

const PG_ERROR_CODES = {
  '23505': 'ER_DUP_ENTRY',
  '23503': 'ER_NO_REFERENCED_ROW_2',
  '23502': 'ER_BAD_NULL_ERROR',
  '23514': 'ER_CHECK_CONSTRAINT_VIOLATED',
  '42P01': 'ER_NO_SUCH_TABLE',
  '42703': 'ER_BAD_FIELD_ERROR',
  '22P02': 'ER_WRONG_VALUE',
  '40P01': 'ER_LOCK_DEADLOCK',
};

function normalizePgError(error) {
  if (error && typeof error === 'object' && typeof error.code === 'string' && /^[0-9A-Z]{5}$/.test(error.code)) {
    error.code = PG_ERROR_CODES[error.code] || `ER_PG_${error.code}`;
  }
  return error;
}

function pgConfig() {
  return {
    host: process.env.POSTGRES_HOST || '127.0.0.1',
    port: Number(process.env.POSTGRES_PORT || 5432),
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DATABASE,
    // Plain TCP only — TLS is intentionally not used for PostgreSQL.
    ssl: false,
    max: connectionLimit,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis: 30000,
    allowExitOnIdle: false,
    // All DATETIME columns are UTC; pin the session timezone so NOW() and
    // timestamp casts behave exactly like mysql2's `timezone: 'Z'`.
    options: '-c timezone=UTC',
  };
}

async function runPg(client, sql, params) {
  const showMatch = SHOW_COLUMNS.exec(sql);
  if (showMatch) return [await showColumnsPg(client, showMatch[1]), undefined];
  const translated = bindParams(translateSql(sql));
  const values = Array.isArray(params) ? params.map((value) => (value === undefined ? null : value)) : params;
  try {
    const result = await client.query(translated, values);
    return shapeResult(result);
  } catch (error) {
    throw normalizePgError(error);
  }
}

function createPgPool(config = pgConfig()) {
  const pgPool = new pg.Pool(config);
  pgPool.on('error', (error) => console.error('PostgreSQL pool error:', error.message));

  // Pin each physical connection's timezone to UTC. The startup `options`
  // parameter already does this; the awaited SET is a fallback for hosts that
  // ignore it. It must be awaited on first checkout — firing it un-awaited
  // from the pool 'connect' event triggers pg's "client already executing a
  // query" deprecation and can interleave with the caller's first real query.
  const utcInitialized = new WeakSet();
  const acquireClient = async () => {
    const client = await pgPool.connect();
    if (!utcInitialized.has(client)) {
      await client.query("SET TIME ZONE 'UTC'").catch(() => {});
      utcInitialized.add(client);
    }
    return client;
  };

  const query = async (sql, params) => {
    const client = await acquireClient();
    try {
      return await runPg(client, sql, params);
    } finally {
      client.release();
    }
  };
  const execute = query;

  const getConnection = async () => {
    const client = await acquireClient();
    return {
      query: (sql, params) => runPg(client, sql, params),
      execute: (sql, params) => runPg(client, sql, params),
      beginTransaction: () => client.query('BEGIN'),
      commit: () => client.query('COMMIT'),
      rollback: () => client.query('ROLLBACK'),
      release: () => client.release(),
    };
  };

  return {
    query,
    execute,
    getConnection,
    end: () => pgPool.end(),
    // Load stats for replica selection: active = checked-out clients,
    // waiting = clients queued because the pool is saturated.
    stats: () => ({ active: pgPool.totalCount - pgPool.idleCount, waiting: pgPool.waitingCount }),
  };
}

const rawPool = isPostgres
  ? createPgPool()
  : mysql.createPool({
      host: process.env.MARIADB_HOST || '127.0.0.1',
      port: Number(process.env.MARIADB_PORT || 3306),
      user: process.env.MARIADB_USER,
      password: process.env.MARIADB_PASSWORD,
      database: process.env.MARIADB_DATABASE,
      waitForConnections: true,
      connectionLimit,
      maxIdle: 1,
      idleTimeout: 5000,
      connectTimeout: 30000,
      queueLimit: 50,
      ssl: process.env.MARIADB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
      charset: 'utf8mb4',
      timezone: 'Z',
      decimalNumbers: true,
    });

// ---------------------------------------------------------------------------
// Primary-database circuit breaker + health monitor
// ---------------------------------------------------------------------------
// After DB_FAILURE_THRESHOLD consecutive connectivity failures the pool is
// considered down: queries fail fast instead of each waiting out the driver's
// 30 s connect timeout, and a background probe retries on a slower cadence.
// When the active dialect is PostgreSQL the outage also raises automatic
// maintenance mode (see autoMaintenanceState) so users see the maintenance
// screen instead of per-request 503s; MariaDB outages only trip the breaker.
const DB_FAILURE_THRESHOLD = 3;
const DB_PROBE_INTERVAL_MS = 60 * 1000;
const DB_RETRY_INTERVAL_MS = 2 * 60 * 1000;
const DB_CIRCUIT_OPEN = 'DB_CIRCUIT_OPEN';

let dbConsecutiveFailures = 0;
let dbDown = false;
let probeInFlight = false;
let probeTimer = null;
let monitorStarted = false;

const DB_CONN_ERROR = /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EPIPE|EAI_AGAIN|PROTOCOL_CONNECTION_LOST|ECONNABORTED|PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR|pool is draining|too many connections|server has gone away|connection terminated|connection timeout|terminating connection|connect ECONN/i;
const DB_CONN_CODES = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', 'EPIPE', 'EAI_AGAIN', 'PROTOCOL_CONNECTION_LOST', 'ECONNABORTED']);

function isDbConnectivityError(error) {
  return error?.code === DB_CIRCUIT_OPEN
    ? false
    : DB_CONN_CODES.has(error?.code) || DB_CONN_ERROR.test(String(error?.code || '')) || DB_CONN_ERROR.test(String(error?.message || ''));
}

function circuitOpenError() {
  const error = new Error(`The ${isPostgres ? 'PostgreSQL' : 'MariaDB'} database is temporarily unavailable.`);
  error.code = DB_CIRCUIT_OPEN;
  return error;
}

function noteDbConnectivityFailure(error) {
  if (!isDbConnectivityError(error)) return;
  dbConsecutiveFailures += 1;
  if (!dbDown && dbConsecutiveFailures >= DB_FAILURE_THRESHOLD) {
    dbDown = true;
    console.error(`Primary database unreachable after ${DB_FAILURE_THRESHOLD} consecutive failures; ${isPostgres ? 'enabling automatic maintenance mode' : 'pausing database access until it recovers'}. Last error:`, error?.message || error);
  }
}

function noteDbSuccess() {
  dbConsecutiveFailures = 0;
  if (dbDown) {
    dbDown = false;
    console.log('Primary database recovered; database access restored.');
  }
}

function scheduleProbe(delay) {
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = setTimeout(runProbe, delay);
  probeTimer.unref?.();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runProbe() {
  if (probeInFlight) return;
  probeInFlight = true;
  try {
    if (dbDown) {
      // Slow cadence while down: a single cheap probe decides recovery.
      try {
        await rawPool.query('SELECT 1');
        noteDbSuccess();
      } catch { /* still down — next probe in DB_RETRY_INTERVAL_MS */ }
    } else {
      // While healthy, run the same 3-attempt check so a silent outage is
      // detected even when there is no traffic to surface it.
      for (let attempt = 0; attempt < DB_FAILURE_THRESHOLD; attempt += 1) {
        try {
          await rawPool.query('SELECT 1');
          noteDbSuccess();
          break;
        } catch (error) {
          noteDbConnectivityFailure(error);
          if (dbDown || attempt === DB_FAILURE_THRESHOLD - 1) break;
          await sleep(250);
        }
      }
    }
  } finally {
    probeInFlight = false;
    scheduleProbe(dbDown ? DB_RETRY_INTERVAL_MS : DB_PROBE_INTERVAL_MS);
  }
}

export function startDbHealthMonitor() {
  if (monitorStarted) return;
  monitorStarted = true;
  // Give the database a moment to accept connections after process start
  // before the first probe; traffic failures count toward the threshold too.
  scheduleProbe(15 * 1000);
}

// Automatic maintenance state for the API layer. Only PostgreSQL outages
// raise it — a MariaDB outage just opens the circuit breaker. Returns null
// when no automatic maintenance applies so callers can fall through to the
// env/Redis maintenance flag.
export function autoMaintenanceState() {
  if (!dbDown || !isPostgres) return null;
  return {
    active: true,
    reason: 'The database is temporarily unreachable. We are retrying automatically — please check back soon.',
  };
}

function guarded(promise) {
  if (dbDown) return Promise.reject(circuitOpenError());
  return promise.then(
    (value) => { dbConsecutiveFailures = 0; return value; },
    (error) => { noteDbConnectivityFailure(error); throw error; },
  );
}

export const pool = {
  query: (sql, params) => guarded(rawPool.query(sql, params)),
  execute: (sql, params) => guarded(rawPool.execute(sql, params)),
  getConnection: () => {
    if (dbDown) return Promise.reject(circuitOpenError());
    return rawPool.getConnection().then(
      (connection) => {
        dbConsecutiveFailures = 0;
        return connection;
      },
      (error) => { noteDbConnectivityFailure(error); throw error; },
    );
  },
  end: () => rawPool.end(),
};

// Read replicas: POSTGRES_READ_URL (default) plus optional per-region URLs
// POSTGRES_READ_URL_SG / POSTGRES_READ_URL_AMS (Postgres dialect only).
// Each variable accepts a COMMA-SEPARATED list of postgres:// URLs — every
// read picks the least-busy node in the region and fails over to its
// siblings, then the primary, on connection errors. app.mjs sets the
// request region from the Vercel geo header; user-facing SELECTs go to the
// matching region's replicas while writes/auth/consistency-sensitive reads
// stay on the primary pool. Unset URLs degrade to the primary pool.
// DISABLE_REGIONAL_DB=true bypasses every read replica — all queries use the
// primary — for when the replica tier is down or unwanted.
export const regionStore = new AsyncLocalStorage();
const readReplicasDisabled = /^(1|true|yes)$/i.test(String(process.env.DISABLE_REGIONAL_DB || '').trim());
if (readReplicasDisabled && (process.env.POSTGRES_READ_URL || process.env.POSTGRES_READ_URL_SG || process.env.POSTGRES_READ_URL_AMS)) {
  console.warn('DISABLE_REGIONAL_DB is set — ignoring POSTGRES_READ_URL* and serving all reads from the primary.');
}

// Region split: Singapore replicas serve Asia + Middle East + Oceania
// (closest to SG); Amsterdam replicas serve the rest of the world
// (Europe, the Americas, Africa). Anything not listed goes to 'ams'.
const SG_REGIONS = new Set(
  'CN JP KP KR MN TW HK MO VN TH KH LA MM MY SG BN ID PH TL IN PK BD LK NP BT MV AF KZ KG UZ TM TJ IR IQ IL PS JO LB SY SA AE BH QA KW OM YE TR CY GE AM AZ AU NZ FJ PG SB VU NC PF WS TO KI FM MH PW NR TV CK NU AS GU MP NF'.split(' ')
);
export function regionForCountry(country) {
  const c = String(country || '').toUpperCase();
  if (!c) return null;
  return SG_REGIONS.has(c) ? 'sg' : 'ams';
}
export function currentRegion() {
  return regionStore.getStore() || null;
}

// Connection-level failures worth failing over on; query-level errors
// (bad SQL, constraint violations) still propagate to the caller.
const isReplicaConnError = (error) =>
  ['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', 'PROTOCOL_CONNECTION_LOST', 'ECONNABORTED'].includes(error?.code)
  || /connection|timeout|terminated|unreachable|too many connections/i.test(String(error?.message || ''));

function makeReadPool(envVar) {
  if (!isPostgres || readReplicasDisabled) return null;
  const urls = String(process.env[envVar] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const members = [];
  for (const url of urls) {
    try {
      const replica = createPgPool({
        connectionString: url,
        ssl: false,
        max: Number(process.env.POSTGRES_READ_POOL_SIZE || 2),
        idleTimeoutMillis: 5000,
        // A dead replica must fail over fast — 30s stalls were the p99/p999
        // killer once the regional tier went live.
        connectionTimeoutMillis: 5000,
        allowExitOnIdle: false,
        options: '-c timezone=UTC',
      });
      replica.query('SELECT 1').catch((error) =>
        console.error(`Postgres read replica (${envVar}) unreachable:`, error?.message || error));
      members.push(replica);
    } catch {
      // Malformed URL — skip this node.
    }
  }
  if (!members.length) return null;

  // Load score: queued (waiting) clients dominate, then active clients.
  // Random jitter breaks ties so nodes share traffic even at idle.
  const score = (member) => {
    const s = member.stats?.() || {};
    return (s.waiting || 0) * 1000 + (s.active || 0) + Math.random();
  };
  const byLoad = () => [...members].sort((a, b) => score(a) - score(b));

  // Try each replica in least-loaded order; connection failures advance to
  // the next sibling, and total replica failure falls back to the primary.
  const query = async (sql, params) => {
    for (const member of byLoad()) {
      try {
        return await member.query(sql, params);
      } catch (error) {
        if (!isReplicaConnError(error)) throw error;
      }
    }
    return pool.query(sql, params);
  };

  return {
    query,
    execute: query,
    getConnection: async () => {
      for (const member of byLoad()) {
        try {
          return await member.getConnection();
        } catch (error) {
          if (!isReplicaConnError(error)) throw error;
        }
      }
      return pool.getConnection();
    },
    end: () => Promise.all(members.map((m) => m.end())),
  };
}

const readPoolDefault = makeReadPool('POSTGRES_READ_URL');
const readPoolSG = makeReadPool('POSTGRES_READ_URL_SG');
const readPoolAMS = makeReadPool('POSTGRES_READ_URL_AMS');

// Back-compat: the original single-replica export.
export const poolRead = readPoolDefault || pool;

// Region-aware read pool for the current request. Falls back: region pool →
// default replica → primary.
export function readPool() {
  const region = currentRegion();
  const regional = region === 'sg' ? readPoolSG : region === 'ams' ? readPoolAMS : null;
  return regional || readPoolDefault || pool;
}
