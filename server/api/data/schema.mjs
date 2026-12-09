import { pool, isPostgres } from '../../core/db.mjs';
import { redisGetJson, redisSetJson } from '../../services/redis.mjs';

export const TABLES = new Set([
  'admin_logs', 'announcement_messages', 'blocked_users', 'ignored_users', 'conversation_members',
  'conversations', 'friend_requests', 'global_messages', 'message_reactions',
  'messages', 'message_reports', 'native_push_tokens', 'notification_digest_state',
  'notification_preferences', 'pinned_conversations', 'user_notifications',
  'poll_options', 'poll_votes', 'polls', 'profiles', 'user_roles',
  'profile_links', 'profile_friend_codes',
  'servers', 'server_members', 'server_roles', 'server_member_roles',
  'server_categories', 'server_invites', 'channel_overwrites',
]);

const columnCache = new Map();

function columnCacheKey(table) {
  return `veyra:v1:cols:${isPostgres ? 'pg' : 'my'}:${table}`;
}

async function fetchColumns(table) {
  const [rows] = await pool.query(`SHOW COLUMNS FROM \`${table}\``);
  const columns = new Map(rows.map((row) => [row.Field, row.Type]));
  columnCache.set(table, columns);
  await redisSetJson(columnCacheKey(table), Object.fromEntries(columns), 3600);
  return columns;
}

export async function columnsFor(table) {
  if (!TABLES.has(table)) throw new Error('Unknown table.');
  if (!columnCache.has(table)) {
    const cached = await redisGetJson(columnCacheKey(table));
    if (cached && typeof cached === 'object') {
      columnCache.set(table, new Map(Object.entries(cached)));
      return columnCache.get(table);
    }
    await fetchColumns(table);
  }
  return columnCache.get(table);
}

export async function refreshColumns(table) {
  if (!TABLES.has(table)) return;
  columnCache.delete(table);
  await fetchColumns(table);
}
