import { pool, isPostgres } from '../../core/db.mjs';
import { updateMessageReceiptsSql } from './shared.mjs';
import { invalidateUnreadCounts } from '../../services/redis.mjs';

export async function markMessage(userId, messageId, column) {
  const sql = isPostgres
    ? `UPDATE messages m SET ${column} = NOW() FROM conversation_members cm WHERE cm.conversation_id = m.conversation_id AND m.id = ? AND cm.user_id = ? AND m.sender_id <> ?`
    : `UPDATE messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id SET m.${column} = CURRENT_TIMESTAMP(3) WHERE m.id = ? AND cm.user_id = ? AND m.sender_id <> ?`;
  const [result] = await pool.execute(sql, [messageId, userId, userId]);
  // read_at changes the unread count; delivered_at does not.
  if (column === 'read_at' && result.affectedRows > 0) void invalidateUnreadCounts(userId);
  return result.affectedRows;
}

export async function markConversationRead(userId, conversationId) {
  const [result] = await pool.execute(
    updateMessageReceiptsSql(true),
    [conversationId, userId, userId],
  );
  if (result.affectedRows > 0) void invalidateUnreadCounts(userId);
  return result.affectedRows;
}

export async function markConversationDelivered(userId, conversationId) {
  const [result] = await pool.execute(updateMessageReceiptsSql(false), [conversationId, userId, userId]);
  return result.affectedRows;
}

export async function markGlobalMentionsRead(userId) {
  await pool.execute('UPDATE profiles SET global_mentions_last_read_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [userId]);
  return null;
}
