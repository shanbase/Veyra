import { randomUUID } from 'node:crypto';
import { pool } from '../../core/db.mjs';
import { boolParam } from './shared.mjs';
import { notifyMessageRequestReceived, notifyMessageRequestAccepted } from '../../services/notifications.mjs';

export async function ensureDirectMessage(userId, otherId) {
  if (!otherId || otherId === userId) throw new Error('Choose another user to start a conversation.');
  const [blocked] = await pool.execute('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [userId, otherId, otherId, userId]);
  if (blocked.length) throw new Error('This conversation is unavailable.');
  const [friendship] = await pool.execute("SELECT id FROM friend_requests WHERE status = 'accepted' AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) LIMIT 1", [userId, otherId, otherId, userId]);
  if (!friendship.length) throw new Error('You can only message accepted friends.');
  const [low, high] = [userId, otherId].sort();
  const [existing] = await pool.execute('SELECT conversation_id FROM dm_pairs WHERE user_low = ? AND user_high = ?', [low, high]);
  if (existing.length) {
    // Friendship just got accepted — a pending message request between the
    // pair is now a normal DM. Opening it also un-closes it for the caller.
    await pool.execute(
      'UPDATE conversations SET is_message_request = ? WHERE id = ? AND is_message_request <> ?',
      [boolParam(false), existing[0].conversation_id, boolParam(false)],
    );
    await pool.execute(
      'UPDATE conversation_members SET closed_at = NULL WHERE conversation_id = ? AND user_id = ? AND closed_at IS NOT NULL',
      [existing[0].conversation_id, userId],
    );
    return existing[0].conversation_id;
  }
  const id = randomUUID();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute('INSERT INTO conversations (id, is_group, created_by) VALUES (?, ?, ?)', [id, boolParam(false), userId]);
    await connection.execute('INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES (?, ?, ?, ?), (?, ?, ?, ?)', [randomUUID(), id, userId, 'member', randomUUID(), id, otherId, 'member']);
    const [claim] = await connection.execute(
      'INSERT IGNORE INTO dm_pairs (user_low, user_high, conversation_id) VALUES (?, ?, ?)',
      [low, high, id],
    );
    if (!claim.affectedRows) {
      await connection.rollback();
      const [pair] = await connection.execute('SELECT conversation_id FROM dm_pairs WHERE user_low = ? AND user_high = ?', [low, high]);
      if (!pair.length) throw new Error('Conversation creation conflicted. Please try again.');
      return pair[0].conversation_id;
    }
    await connection.commit();
    return id;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

// Per-user "Close Chat": hides the DM from the caller's list only. Messages
// stay untouched until EVERY member has closed it — then the conversation
// and its messages are deleted for real.
export async function closeDm(userId, conversationId) {
  const [rows] = await pool.execute('SELECT server_id FROM conversations WHERE id = ? LIMIT 1', [conversationId]);
  const conv = rows[0];
  if (!conv || conv.server_id) throw new Error('Direct message not found.');
  const [member] = await pool.execute('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1', [conversationId, userId]);
  if (!member.length) throw new Error('You are not a member of this conversation.');
  await pool.execute('UPDATE conversation_members SET closed_at = CURRENT_TIMESTAMP(3) WHERE conversation_id = ? AND user_id = ?', [conversationId, userId]);
  const [members] = await pool.execute('SELECT closed_at FROM conversation_members WHERE conversation_id = ?', [conversationId]);
  const allClosed = members.length > 0 && members.every((m) => m.closed_at);
  if (!allClosed) return 'closed';
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute('DELETE FROM messages WHERE conversation_id = ?', [conversationId]);
    await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ?', [conversationId]);
    await connection.execute('DELETE FROM dm_pairs WHERE conversation_id = ?', [conversationId]);
    await connection.execute('DELETE FROM conversations WHERE id = ?', [conversationId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
  return 'deleted';
}

// DM-without-friendship entry point (Message button on a non-friend's
// profile). Accepted friends get the normal DM; everyone else needs the
// recipient's allow_message_requests setting on, and the conversation is
// created flagged as a pending message request for the recipient.
export async function getOrCreateRequestDm(userId, otherId) {
  if (!otherId || otherId === userId) throw new Error('Choose another user to start a conversation.');
  const [blocked] = await pool.execute('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [userId, otherId, otherId, userId]);
  if (blocked.length) throw new Error('This conversation is unavailable.');
  const [friendship] = await pool.execute("SELECT id FROM friend_requests WHERE status = 'accepted' AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) LIMIT 1", [userId, otherId, otherId, userId]);
  if (friendship.length) return ensureDirectMessage(userId, otherId);
  const [low, high] = [userId, otherId].sort();
  const [existing] = await pool.execute('SELECT conversation_id FROM dm_pairs WHERE user_low = ? AND user_high = ?', [low, high]);
  if (existing.length) {
    await pool.execute(
      'UPDATE conversation_members SET closed_at = NULL WHERE conversation_id = ? AND user_id = ? AND closed_at IS NOT NULL',
      [existing[0].conversation_id, userId],
    );
    return existing[0].conversation_id;
  }
  const [target] = await pool.execute('SELECT allow_message_requests FROM profiles WHERE id = ? LIMIT 1', [otherId]);
  if (target.length && !target[0].allow_message_requests) {
    throw new Error('This user is not accepting message requests.');
  }
  const id = randomUUID();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute('INSERT INTO conversations (id, is_group, created_by, is_message_request) VALUES (?, ?, ?, ?)', [id, boolParam(false), userId, boolParam(true)]);
    await connection.execute('INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES (?, ?, ?, ?), (?, ?, ?, ?)', [randomUUID(), id, userId, 'member', randomUUID(), id, otherId, 'member']);
    const [claim] = await connection.execute(
      'INSERT IGNORE INTO dm_pairs (user_low, user_high, conversation_id) VALUES (?, ?, ?)',
      [low, high, id],
    );
    if (!claim.affectedRows) {
      await connection.rollback();
      const [pair] = await connection.execute('SELECT conversation_id FROM dm_pairs WHERE user_low = ? AND user_high = ?', [low, high]);
      if (!pair.length) throw new Error('Conversation creation conflicted. Please try again.');
      return pair[0].conversation_id;
    }
    await connection.commit();
    void notifyMessageRequestReceived(id, userId, otherId).catch((error) => console.error('Message request notification failed:', error));
    return id;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

// Pending incoming message requests for the sidebar badge + requests page.
export async function getUserMessageRequests(userId) {
  const [rows] = await pool.execute(
    `SELECT c.id AS conversation_id, c.created_at,
      p.id AS other_user_id, p.username, p.display_name, p.avatar_url
     FROM conversations c
     JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> ?
     JOIN profiles p ON p.id = other.user_id
     WHERE c.is_message_request = ? AND c.created_by <> ?
       AND EXISTS (SELECT 1 FROM conversation_members mine WHERE mine.conversation_id = c.id AND mine.user_id = ?)
     ORDER BY c.created_at DESC`,
    [userId, boolParam(true), userId, userId],
  );
  return rows;
}

// Recipient accepts (request becomes a normal DM) or declines (the whole
// conversation is deleted) a pending message request.
export async function respondMessageRequest(userId, conversationId, accept) {
  const [rows] = await pool.execute('SELECT created_by, is_message_request FROM conversations WHERE id = ? LIMIT 1', [conversationId]);
  const conv = rows[0];
  if (!conv || !conv.is_message_request) throw new Error('No pending message request found.');
  if (conv.created_by === userId) throw new Error('Only the recipient can respond to this request.');
  const [member] = await pool.execute('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1', [conversationId, userId]);
  if (!member.length) throw new Error('You are not a member of this conversation.');
  if (accept) {
    await pool.execute('UPDATE conversations SET is_message_request = ? WHERE id = ?', [boolParam(false), conversationId]);
    void notifyMessageRequestAccepted(conversationId, userId, conv.created_by).catch((error) => console.error('Message request acceptance notification failed:', error));
    return 'accepted';
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute('DELETE FROM messages WHERE conversation_id = ?', [conversationId]);
    await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ?', [conversationId]);
    await connection.execute('DELETE FROM dm_pairs WHERE conversation_id = ?', [conversationId]);
    await connection.execute('DELETE FROM conversations WHERE id = ?', [conversationId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
  return 'declined';
}
