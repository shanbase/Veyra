import { randomUUID } from 'node:crypto';
import { pool, readPool } from '../../core/db.mjs';
import { ensureDirectMessage } from '../rpc.mjs';
import { computeChannelPermissions, hasPerm, isTimedOut, PERMISSIONS } from '../rpc/permissions.mjs';
import { notifyNewMessage, notifyFriendRequestReceived, notifyFriendRequestAccepted } from '../../services/notifications.mjs';
import { bumpThreadReplyCount } from '../../services/threads.mjs';
import { invalidateUserRole } from '../../services/redis.mjs';
import { encryptRowForTable } from '../../services/encryption.mjs';
import { invalidateSessionHashes } from '../auth/shared.mjs';
import { columnsFor } from './schema.mjs';
import { filterSql, parseOr, selection, identifier, normalizeRowTemporalValues } from './filters.mjs';
import { policy } from './policies.mjs';
import { canInsert, sanitizeProfileFields, validateProfileLinkPatch, messagePayloadAllowed, validateStickerRefs, MESSAGE_TABLES } from './validation.mjs';
import { EZMSG_ENABLED, ezmsgEnqueue } from './ezmsg.mjs';

const MAX_WRITE_ROWS = 200;
// Profile fields mirrored into the cached session row by authenticateRequest.
// When one changes, cached sessions for that user must be invalidated or
// /api/auth/me keeps serving the old values for up to a minute.
const IDENTITY_PROFILE_FIELDS = ['username', 'display_name', 'avatar_url', 'banner_url'];

export async function queryDataUncached(userId, payload) {
  const { table, operation = 'select' } = payload || {};
  const columns = await columnsFor(table);
  if (!['select', 'insert', 'update', 'delete', 'upsert'].includes(operation)) throw new Error('Unsupported operation.');
  const requested = selection(payload.columns, columns);
  const filters = filterSql(payload.filters, columns);
  const or = parseOr(payload.or, columns);
  const where = [filters.sql, ...(or.sql ? [or.sql] : [])];
  const filterArgs = [...filters.args, ...or.args];
  const access = await policy(table, userId, operation);
  const whereSql = [...where, `(${access.sql})`].join(' AND ');
  const whereArgs = [...filterArgs, ...access.args];

  if (operation === 'select') {
    const countRequested = payload.count === 'exact';
    const countPromise = countRequested
      ? readPool().execute(`SELECT COUNT(*) AS total FROM \`${table}\` t WHERE ${whereSql}`, whereArgs)
          .then(([rows]) => Number(rows[0]?.total || 0))
      : null;
    if (payload.head) return { data: null, count: countPromise ? await countPromise : null };
    const order = (payload.order || []).map(({ column, ascending }) => `${identifier(column, columns)} ${ascending === false ? 'DESC' : 'ASC'}`).join(', ');
    const limit = Math.min(Math.max(Number(payload.limit ?? 100), 0), 500);
    const offset = Math.max(Number(payload.offset || 0), 0);
    const [rows] = await readPool().execute(
      `SELECT ${requested} FROM \`${table}\` t WHERE ${whereSql}${order ? ` ORDER BY ${order}` : ''} LIMIT ${limit} OFFSET ${offset}`,
      whereArgs,
    );
    return { data: payload.single ? rows[0] ?? null : rows, count: countPromise ? await countPromise : null };
  }

  if (operation === 'insert' || operation === 'upsert') {
    const inputRows = (Array.isArray(payload.values) ? payload.values : [payload.values]).filter(Boolean);
    if (inputRows.length > MAX_WRITE_ROWS) throw new Error('Too many rows in one request.');
    if (!inputRows.length) return { data: [], count: 0 };
    const inserted = [];
    const queuedResponses = [];
    const persistedRows = [];
    for (const input of inputRows) {
      const row = { ...input };
      if (columns.has('id') && !row.id) row.id = randomUUID();
      if (!await canInsert(table, row, userId, access)) throw new Error('Not allowed to insert this row.');
      const normalizedRow = normalizeRowTemporalValues(row, columns);
      if (table === 'profiles') sanitizeProfileFields(normalizedRow);
      if (MESSAGE_TABLES.has(table)) await validateStickerRefs(userId, normalizedRow.image_url);
      if (operation === 'insert' && EZMSG_ENABLED && MESSAGE_TABLES.has(table)) {
        const queued = await ezmsgEnqueue(table, normalizedRow, row, userId, columns, requested);
        if (queued) {
          queuedResponses.push(queued.response);
          continue;
        }
      }
      persistedRows.push(row);
      const storedRow = encryptRowForTable(table, normalizedRow);
      const keys = Object.keys(storedRow);
      for (const key of keys) identifier(key, columns);
      if (!keys.length) throw new Error('Insert data is empty.');
      const updateKeys = operation === 'upsert' ? keys.filter((key) => key !== 'id' && key !== 'user_id') : [];
      const insertSql = `INSERT INTO \`${table}\` (${keys.map((key) => `\`${key}\``).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})${operation === 'upsert' && updateKeys.length ? ` ON DUPLICATE KEY UPDATE ${updateKeys.map((key) => `\`${key}\` = VALUES(\`${key}\`)`).join(', ')}` : ''}`;
      const insertArgs = keys.map((key) => storedRow[key]);
      if (table === 'native_push_tokens' && typeof row.token === 'string' && row.token) {
        await pool.execute('UPDATE native_push_tokens SET enabled = FALSE WHERE token = ? AND user_id <> ?', [row.token, userId]);
      }
      if (table === 'poll_votes') {
        const connection = await pool.getConnection();
        try {
          await connection.beginTransaction();
          const [polls] = await connection.execute('SELECT multiple_choice FROM polls WHERE id = ? AND closed_at IS NULL AND ends_at > CURRENT_TIMESTAMP(3)', [row.poll_id]);
          if (!polls.length) throw new Error('This poll is closed.');
          if (!polls[0].multiple_choice) await connection.execute('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ? AND option_id <> ?', [row.poll_id, row.user_id, row.option_id]);
          await connection.execute(insertSql, insertArgs);
          await connection.commit();
        } catch (error) {
          await connection.rollback();
          throw error;
        } finally { connection.release(); }
        inserted.push(row.id ?? row.user_id);
      } else {
        const [result] = await pool.execute(insertSql, insertArgs);
        inserted.push(row.id ?? row.user_id ?? result.insertId);
      }
    }
    const rows = operation === 'upsert' && table === 'friend_requests'
      ? await fetchUpsertedFriendRequests(inputRows, requested)
      : [...await fetchByIds(table, inserted, requested, columns), ...queuedResponses];
    if (['messages', 'global_messages', 'announcement_messages'].includes(table)) {
      for (const row of persistedRows) {
        void notifyNewMessage(table, row).catch((error) => console.error('Notification delivery failed:', error));
        if (table === 'messages') {
          void bumpThreadReplyCount(row.conversation_id).catch(() => {});
          // A new message makes a closed DM visible to everyone again.
          void pool.execute('UPDATE conversation_members SET closed_at = NULL WHERE conversation_id = ? AND closed_at IS NOT NULL', [row.conversation_id]).catch(() => {});
        }
      }
    }
    if (table === 'friend_requests') {
      for (const row of persistedRows) {
        if ((row.status || 'pending') === 'pending') {
          void notifyFriendRequestReceived(row).catch((error) => console.error('Friend request notification failed:', error));
        } else if (row.status === 'accepted') {
          void notifyFriendRequestAccepted(row.sender_id, row.receiver_id, row.id || null).catch((error) => console.error('Friend acceptance notification failed:', error));
        }
      }
    }
    if (table === 'user_roles') await invalidateUserRole(...rows.map((row) => row.user_id));
    const allQueued = queuedResponses.length > 0 && inserted.length === 0;
    return { data: payload.single ? rows[0] ?? null : rows, count: rows.length, ...(allQueued ? { queued: true } : {}) };
  }

  if (operation === 'update') {
    const normalizedPatch = normalizeRowTemporalValues(payload.values || {}, columns);
    if (table === 'profiles') sanitizeProfileFields(normalizedPatch);
    if (table === 'profile_links') validateProfileLinkPatch(normalizedPatch);
    const patch = encryptRowForTable(table, normalizedPatch);
    const keys = Object.keys(patch);
    for (const key of keys) identifier(key, columns);
    if (!keys.length) return { data: [], count: 0 };
    const protectedColumns = new Set(['id']);
    const protectedByTable = {
      profiles: ['id', 'created_at'], user_roles: ['user_id'], conversations: ['created_by', 'is_group', 'created_at'],
      conversation_members: ['conversation_id', 'user_id', 'role', 'joined_at'], friend_requests: ['sender_id', 'receiver_id', 'source'],
      messages: ['conversation_id', 'sender_id', 'read_at', 'delivered_at', 'reply_to_id', 'created_at', 'is_forwarded', 'thread_conversation_id', 'thread_reply_count'],
      global_messages: ['sender_id', 'reply_to_id', 'created_at'],
      announcement_messages: ['sender_id', 'reply_to_id', 'created_at'],
      message_reactions: ['message_id', 'user_id'],
      blocked_users: ['blocker_id', 'blocked_id'], ignored_users: ['ignorer_id', 'ignored_id'], pinned_conversations: ['user_id', 'conversation_id'],
      polls: ['created_by', 'conversation_id'], poll_options: ['poll_id'],
      poll_votes: ['poll_id', 'option_id', 'user_id'], notification_preferences: ['user_id'],
      notification_digest_state: ['user_id', 'channel_key'], native_push_tokens: ['user_id'],
      user_notifications: ['id', 'user_id', 'actor_id', 'type', 'title', 'body', 'conversation_id', 'server_id', 'channel_id', 'friend_request_id', 'message_id', 'created_at'],
      profile_links: ['id', 'user_id', 'created_at'], profile_friend_codes: ['id', 'user_id', 'created_at'],
    };
    for (const column of protectedByTable[table] || []) protectedColumns.add(column);
    if (keys.some((key) => protectedColumns.has(key))) throw new Error('This field cannot be changed.');
    if (MESSAGE_TABLES.has(table) && !messagePayloadAllowed(patch)) throw new Error('Message content is too large.');
    if (table === 'messages' && ('content' in patch || 'image_url' in patch)) {
      const [editConvs] = await pool.execute(`SELECT DISTINCT t.conversation_id FROM \`${table}\` t WHERE ${whereSql}`, whereArgs);
      for (const editConv of editConvs) {
        const [convRows] = await pool.execute('SELECT server_id FROM conversations WHERE id = ? LIMIT 1', [editConv.conversation_id]);
        const editServerId = convRows[0]?.server_id;
        if (!editServerId) continue;
        if (await isTimedOut(userId, editServerId)) throw new Error('You are timed out and cannot edit messages.');
        const bits = await computeChannelPermissions(userId, editConv.conversation_id);
        if (!hasPerm(bits, PERMISSIONS.VIEW_CHANNEL) || !hasPerm(bits, PERMISSIONS.SEND_MESSAGES)) throw new Error('Not allowed to edit this message.');
        if ('image_url' in patch && patch.image_url && !String(patch.image_url).startsWith('expired:') && !hasPerm(bits, PERMISSIONS.ATTACH_FILES)) {
          throw new Error('Not allowed to edit this message.');
        }
        if ('content' in normalizedPatch && typeof normalizedPatch.content === 'string' && /(^|\s)@(everyone|here)(?=$|[^A-Za-z0-9_])/i.test(normalizedPatch.content) && !hasPerm(bits, PERMISSIONS.MENTION_EVERYONE)) {
          throw new Error('Not allowed to edit this message.');
        }
      }
    }
    if (MESSAGE_TABLES.has(table)) await validateStickerRefs(userId, patch.image_url);
    const [matched] = await pool.execute(`SELECT COUNT(*) AS total FROM \`${table}\` t WHERE ${whereSql}`, whereArgs);
    if (Number(matched[0]?.total || 0) > MAX_WRITE_ROWS) throw new Error('Too many rows match this update.');
    const friendRows = table === 'friend_requests' && patch.status === 'accepted'
      ? (await pool.execute(`SELECT sender_id, receiver_id FROM \`${table}\` t WHERE ${whereSql}`, whereArgs))[0]
      : [];
    const roleUserIds = table === 'user_roles'
      ? (await pool.execute(`SELECT user_id FROM \`${table}\` t WHERE ${whereSql}`, whereArgs))[0].map((row) => row.user_id)
      : [];
    const identityProfileIds = table === 'profiles' && keys.some((key) => IDENTITY_PROFILE_FIELDS.includes(key))
      ? (await pool.execute(`SELECT id FROM \`${table}\` t WHERE ${whereSql}`, whereArgs))[0].map((row) => row.id)
      : [];
    const [result] = await pool.execute(`UPDATE \`${table}\` t SET ${keys.map((key) => `\`${key}\` = ?`).join(', ')} WHERE ${whereSql}`, [...keys.map((key) => patch[key]), ...whereArgs]);
    if (roleUserIds.length) await invalidateUserRole(...roleUserIds);
    for (const profileId of identityProfileIds) {
      const [sessions] = await pool.execute('SELECT token_hash FROM auth_sessions WHERE user_id = ?', [profileId]);
      await invalidateSessionHashes(...sessions.map((row) => row.token_hash));
    }
    for (const friendship of friendRows) {
      await ensureDirectMessage(friendship.sender_id, friendship.receiver_id);
      void notifyFriendRequestAccepted(friendship.sender_id, friendship.receiver_id).catch((error) => console.error('Friend acceptance notification failed:', error));
    }
    return { data: payload.returning ? await fetchSelection(table, requested, whereSql, whereArgs) : null, count: result.affectedRows };
  }

  if (operation === 'delete') {
    if (!columns.has('id')) {
      const [matched] = await pool.execute(`SELECT COUNT(*) AS total FROM \`${table}\` t WHERE ${whereSql}`, whereArgs);
      if (Number(matched[0]?.total || 0) > MAX_WRITE_ROWS) throw new Error('Too many rows match this delete.');
      const before = payload.returning ? await fetchSelection(table, requested, whereSql, whereArgs) : null;
      const [result] = await pool.execute(`DELETE FROM \`${table}\` AS t WHERE ${whereSql}`, whereArgs);
      return { data: before, count: result.affectedRows ?? 0 };
    }
    const realtimeColumns = ['id', 'user_id', 'conversation_id', 'message_id', 'poll_id', 'option_id', 'sender_id', 'receiver_id', 'blocker_id', 'blocked_id', 'group_id']
      .filter((column) => columns.has(column));
    const [rows] = await pool.execute(`SELECT ${realtimeColumns.map((column) => `t.\`${column}\``).join(', ')} FROM \`${table}\` t WHERE ${whereSql} LIMIT ${MAX_WRITE_ROWS + 1}`, whereArgs);
    if (rows.length > MAX_WRITE_ROWS) throw new Error('Too many rows match this delete.');
    if (!rows.length) return { data: payload.returning ? [] : null, count: 0 };
    const ids = rows.map((row) => row.id);
    const before = payload.returning ? await fetchByIds(table, ids, requested, columns) : null;
    await pool.execute(`DELETE FROM \`${table}\` WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    if (['messages', 'global_messages', 'announcement_messages'].includes(table)) {
      await pool.execute(`DELETE FROM message_reactions WHERE message_id IN (${ids.map(() => '?').join(',')})`, ids);
    }
    if (table === 'user_roles') await invalidateUserRole(...rows.map((row) => row.user_id));
    return { data: before, count: ids.length, realtimeRows: rows };
  }
}

async function fetchSelection(table, requested, whereSql, args) {
  const [rows] = await pool.execute(`SELECT ${requested} FROM \`${table}\` t WHERE ${whereSql}`, args);
  return rows;
}

async function fetchByIds(table, ids, requested, columns) {
  if (!ids.length) return [];
  const key = columns.has('id') ? 'id' : columns.has('user_id') ? 'user_id' : null;
  if (!key) return [];
  const idColumn = identifier(key, columns);
  const [rows] = await pool.execute(`SELECT ${requested} FROM \`${table}\` WHERE ${idColumn} IN (${ids.map(() => '?').join(',')})`, ids);
  return rows;
}

async function fetchUpsertedFriendRequests(rows, requested) {
  const clauses = rows.map(() => '(sender_id = ? AND receiver_id = ?)').join(' OR ');
  const args = rows.flatMap((row) => [row.sender_id, row.receiver_id]);
  const [result] = await pool.execute(`SELECT ${requested} FROM friend_requests WHERE ${clauses}`, args);
  return result;
}
