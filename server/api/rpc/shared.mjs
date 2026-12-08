import { pool, isPostgres } from '../../core/db.mjs';
import { cachedUserRoles } from '../../services/redis.mjs';

export const boolParam = (value) => (isPostgres ? Boolean(value) : value ? 1 : 0);

export function updateMessageReceiptsSql(read) {
  if (!isPostgres) {
    const sets = read
      ? 'm.read_at = CURRENT_TIMESTAMP(3), m.delivered_at = COALESCE(m.delivered_at, CURRENT_TIMESTAMP(3))'
      : 'm.delivered_at = CURRENT_TIMESTAMP(3)';
    return `UPDATE messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id SET ${sets} WHERE m.conversation_id = ? AND cm.user_id = ? AND m.sender_id <> ? AND m.${read ? 'read_at' : 'delivered_at'} IS NULL`;
  }
  const sets = read
    ? 'read_at = NOW(), delivered_at = COALESCE(delivered_at, NOW())'
    : 'delivered_at = NOW()';
  return `UPDATE messages m SET ${sets} FROM conversation_members cm WHERE cm.conversation_id = m.conversation_id AND m.conversation_id = ? AND cm.user_id = ? AND m.sender_id <> ? AND m.${read ? 'read_at' : 'delivered_at'} IS NULL`;
}

export async function adminCheck(userId, connection = pool) {
  if (connection === pool) return (await cachedUserRoles(userId)).admin;
  const [rows] = await connection.execute("SELECT 1 FROM user_roles WHERE user_id = ? AND role IN ('admin','super_admin') LIMIT 1", [userId]);
  return rows.length > 0;
}

export async function groupRole(userId, conversationId, connection = pool) {
  const [rows] = await connection.execute('SELECT role FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1', [conversationId, userId]);
  return rows[0]?.role || null;
}

export const MAX_GROUP_MEMBERS = 500;
