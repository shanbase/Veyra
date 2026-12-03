import { randomUUID } from 'node:crypto';
import { pool } from '../../core/db.mjs';
import { boolParam } from './shared.mjs';

export async function ensureDirectMessage(userId, otherId) {
  if (!otherId || otherId === userId) throw new Error('Choose another user to start a conversation.');
  const [blocked] = await pool.execute('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [userId, otherId, otherId, userId]);
  if (blocked.length) throw new Error('This conversation is unavailable.');
  const [friendship] = await pool.execute("SELECT id FROM friend_requests WHERE status = 'accepted' AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) LIMIT 1", [userId, otherId, otherId, userId]);
  if (!friendship.length) throw new Error('You can only message accepted friends.');
  // Fast path: an existing DM for this pair.
  const [low, high] = [userId, otherId].sort();
  const [existing] = await pool.execute('SELECT conversation_id FROM dm_pairs WHERE user_low = ? AND user_high = ?', [low, high]);
  if (existing.length) return existing[0].conversation_id;
  // Atomic claim: dm_pairs' primary key guarantees exactly one concurrent
  // caller wins the insert; losers read the winner's conversation_id. The
  // conversation must exist before the pair row because dm_pairs has a FK to
  // conversations. Losers roll back their own conversation/members, so no
  // orphan rows remain.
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
