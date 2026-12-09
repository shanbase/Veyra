import { randomUUID } from 'node:crypto';
import { pool } from '../../core/db.mjs';
import { encryptField } from '../../services/encryption.mjs';
import { notifyNewMessage } from '../../services/notifications.mjs';
import { boolParam, adminCheck } from './shared.mjs';
import { computeChannelPermissions, hasPerm, isTimedOut, PERMISSIONS } from './permissions.mjs';

export async function createPoll(userId, args = {}) {
  const channel = String(args._channel || '');
  const question = String(args._question || '').trim();
  const options = (Array.isArray(args._options) ? args._options : [])
    .map((option) => String(option ?? '').trim())
    .filter(Boolean);
  const endsAt = new Date(args._ends_at);
  const conversationId = channel === 'dm' ? String(args._conversation_id || '') : null;
  if (!['dm', 'global', 'announcement'].includes(channel)) throw new Error('Invalid poll channel.');
  if (channel === 'dm' && !conversationId) throw new Error('A conversation is required for direct-message polls.');
  if (!question || question.length > 300) throw new Error('Poll question is required (300 characters max).');
  if (options.length < 2 || options.length > 10) throw new Error('Polls need between 2 and 10 options.');
  if (options.some((option) => option.length > 150)) throw new Error('Poll options must be 150 characters or fewer.');
  if (Number.isNaN(endsAt.getTime()) || endsAt.getTime() <= Date.now() + 60_000) {
    throw new Error('Poll end time must be at least a minute in the future.');
  }

  const connection = await pool.getConnection();
  const pollId = randomUUID();
  const messageId = randomUUID();
  const messageTable = channel === 'dm' ? 'messages' : channel === 'announcement' ? 'announcement_messages' : 'global_messages';
  const endsAtDb = endsAt.toISOString().slice(0, 23).replace('T', ' ');
  try {
    await connection.beginTransaction();
    if (channel === 'dm') {
      const [members] = await connection.execute(
        'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
        [conversationId, userId],
      );
      if (!members.length) throw new Error('You are not a member of this conversation.');
      const [conv] = await connection.execute('SELECT server_id FROM conversations WHERE id = ? LIMIT 1', [conversationId]);
      if (conv[0]?.server_id) {
        if (await isTimedOut(userId, conv[0].server_id, connection)) throw new Error('You are timed out and cannot create polls.');
        const bits = await computeChannelPermissions(userId, conversationId, connection);
        if (!hasPerm(bits, PERMISSIONS.VIEW_CHANNEL) || !hasPerm(bits, PERMISSIONS.SEND_MESSAGES)) {
          throw new Error('You cannot create polls in this channel.');
        }
      }
    } else if (channel === 'announcement' && !await adminCheck(userId, connection)) {
      throw new Error('Admin access required.');
    }
    await connection.execute(
      'INSERT INTO polls (id, channel, conversation_id, created_by, question, multiple_choice, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [pollId, channel, conversationId, userId, encryptField(question), boolParam(args._multiple_choice), endsAtDb],
    );
    for (const [position, text] of options.entries()) {
      await connection.execute(
        'INSERT INTO poll_options (id, poll_id, text, position) VALUES (?, ?, ?, ?)',
        [randomUUID(), pollId, text, position],
      );
    }
    const marker = `[[poll:${pollId}]]`;
    if (channel === 'dm') {
      await connection.execute(
        'INSERT INTO messages (id, conversation_id, sender_id, content) VALUES (?, ?, ?, ?)',
        [messageId, conversationId, userId, encryptField(marker)],
      );
    } else {
      await connection.execute(
        `INSERT INTO ${messageTable} (id, sender_id, content) VALUES (?, ?, ?)`,
        [messageId, userId, encryptField(marker)],
      );
    }
    await connection.execute('UPDATE polls SET message_id = ? WHERE id = ?', [messageId, pollId]);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  const notificationRow = { id: messageId, conversation_id: conversationId, sender_id: userId, content: `[[poll:${pollId}]]` };
  void notifyNewMessage(messageTable, notificationRow).catch((error) => console.error('Poll notification failed:', error));
  return {
    poll_id: pollId,
    message_id: messageId,
    message: { ...notificationRow, table: messageTable },
  };
}

export async function finalizePoll(userId, pollId, isAdmin) {
  await pool.execute('UPDATE polls SET closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP(3)) WHERE id = ? AND (created_by = ? OR ends_at <= CURRENT_TIMESTAMP(3) OR ? = 1)', [pollId, userId, isAdmin ? 1 : 0]);
  const [rows] = await pool.execute('SELECT closed_at FROM polls WHERE id = ?', [pollId]);
  return rows[0]?.closed_at ?? null;
}
