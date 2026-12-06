import { randomUUID } from 'node:crypto';
import { pool, readPool } from '../../core/db.mjs';
import { ensureDirectMessage } from '../rpc.mjs';
import { notifyNewMessage } from '../../services/notifications.mjs';
import { bumpThreadReplyCount } from '../../services/threads.mjs';
import { invalidateUserRole } from '../../services/redis.mjs';
import { encryptRowForTable } from '../../services/encryption.mjs';
import { columnsFor } from './schema.mjs';
import { filterSql, parseOr, selection, identifier, normalizeRowTemporalValues } from './filters.mjs';
import { policy } from './policies.mjs';
import { canInsert, sanitizeProfileFields, validateProfileLinkPatch, messagePayloadAllowed, validateStickerRefs, MESSAGE_TABLES } from './validation.mjs';
import { EZMSG_ENABLED, ezmsgEnqueue } from './ezmsg.mjs';

const MAX_WRITE_ROWS = 200;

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
    // User-facing reads may hit the read replica (poolRead === pool unless
    // POSTGRES_READ_URL is configured). Writes and consistency-sensitive
    // queries below always use the primary.
    const countRequested = payload.count === 'exact';
    // COUNT and the row SELECT are independent — run them concurrently so a
    // counted query costs one round trip of latency, not two.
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
      // Sticker refs must point at real stickers of a server the sender
      // belongs to — checked before any write, including the EZMSG queue.
      if (MESSAGE_TABLES.has(table)) await validateStickerRefs(userId, normalizedRow.image_url);
      // EZMSG write-behind (REDIS_EZMSG=true): message inserts are queued in
      // Redis and persisted by the drain worker; the API still returns the
      // row shape immediately. Falls through to a direct insert when Redis
      // is unavailable so messaging never depends on the queue.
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
      // An FCM token identifies a device, not an account: when a different
      // user registers a token this device already used, retire the old
      // account's row so one device never receives two accounts' pushes.
      if (table === 'native_push_tokens' && typeof row.token === 'string' && row.token) {
        await pool.execute('UPDATE native_push_tokens SET enabled = FALSE WHERE token = ? AND user_id <> ?', [row.token, userId]);
      }
      if (table === 'poll_votes') {
        // Single-choice votes delete-then-insert; both must be atomic or two
        // concurrent votes on different options can both land.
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
      // Queued rows are notified by the drain worker once actually persisted.
      for (const row of persistedRows) {
        void notifyNewMessage(table, row).catch((error) => console.error('Notification delivery failed:', error));
        if (table === 'messages') {
          void bumpThreadReplyCount(row.conversation_id).catch(() => {});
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
      // Receipt timestamps and thread linkage are server-managed: a sender
      // must not be able to forge read/delivered state or rewrite replies.
      // Content/edited_at/pin fields stay writable — the composer uses them.
      messages: ['conversation_id', 'sender_id', 'read_at', 'delivered_at', 'reply_to_id', 'created_at', 'is_forwarded', 'thread_conversation_id', 'thread_reply_count'],
      global_messages: ['sender_id', 'reply_to_id', 'created_at'],
      announcement_messages: ['sender_id', 'reply_to_id', 'created_at'],
      message_reactions: ['message_id', 'user_id'],
      blocked_users: ['blocker_id', 'blocked_id'], pinned_conversations: ['user_id', 'conversation_id'],
      polls: ['created_by', 'conversation_id'], poll_options: ['poll_id'],
      poll_votes: ['poll_id', 'option_id', 'user_id'], notification_preferences: ['user_id'],
      notification_digest_state: ['user_id', 'channel_key'], native_push_tokens: ['user_id'],
      profile_links: ['id', 'user_id', 'created_at'], profile_friend_codes: ['id', 'user_id', 'created_at'],
    };
    for (const column of protectedByTable[table] || []) protectedColumns.add(column);
    if (keys.some((key) => protectedColumns.has(key))) throw new Error('This field cannot be changed.');
    if (MESSAGE_TABLES.has(table) && !messagePayloadAllowed(patch)) throw new Error('Message content is too large.');
    if (MESSAGE_TABLES.has(table)) await validateStickerRefs(userId, patch.image_url);
    // UPDATE has no LIMIT in the policy-scoped WHERE; cap the blast radius so
    // one request cannot rewrite every row the policy happens to allow.
    const [matched] = await pool.execute(`SELECT COUNT(*) AS total FROM \`${table}\` t WHERE ${whereSql}`, whereArgs);
    if (Number(matched[0]?.total || 0) > MAX_WRITE_ROWS) throw new Error('Too many rows match this update.');
    const friendRows = table === 'friend_requests' && patch.status === 'accepted'
      ? (await pool.execute(`SELECT sender_id, receiver_id FROM \`${table}\` t WHERE ${whereSql}`, whereArgs))[0]
      : [];
    // user_roles updates need the affected user_ids up front so the cached
    // role flags can be invalidated (the UPDATE itself returns no rows).
    const roleUserIds = table === 'user_roles'
      ? (await pool.execute(`SELECT user_id FROM \`${table}\` t WHERE ${whereSql}`, whereArgs))[0].map((row) => row.user_id)
      : [];
    const [result] = await pool.execute(`UPDATE \`${table}\` t SET ${keys.map((key) => `\`${key}\` = ?`).join(', ')} WHERE ${whereSql}`, [...keys.map((key) => patch[key]), ...whereArgs]);
    if (roleUserIds.length) await invalidateUserRole(...roleUserIds);
    for (const friendship of friendRows) await ensureDirectMessage(friendship.sender_id, friendship.receiver_id);
    return { data: payload.returning ? await fetchSelection(table, requested, whereSql, whereArgs) : null, count: result.affectedRows };
  }

  if (operation === 'delete') {
    // Tables without a surrogate `id` column (composite PKs like
    // notification_preferences / notification_digest_state) delete directly
    // by the policy-scoped WHERE instead of an id IN (...) list.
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
    // message_reactions.message_id is polymorphic with no FK — clean up
    // reactions for deleted messages explicitly.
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
