import { randomUUID } from 'node:crypto';
import { pool, readPool } from '../../core/db.mjs';
import { boolParam, groupRole, MAX_GROUP_MEMBERS } from './shared.mjs';
import { getUnreadCounts } from '../../services/redis.mjs';

// Unread counts come from the Redis map (bumped on message insert, recomputed
// from a single GROUP BY on TTL expiry) instead of a correlated COUNT(*) per
// conversation — the sidebar refreshes this on every message burst.
async function attachUnreadCounts(userId, rows, idField = 'conversation_id') {
  const unread = await getUnreadCounts(userId);
  for (const row of rows) row.unread_count = Number(unread[String(row[idField])] || 0);
  return rows;
}

export async function userDmList(userId) {
  const [rows] = await readPool().execute(
    `SELECT c.id AS conversation_id, other.user_id AS other_user_id,
      p.username AS other_username, p.display_name AS other_display_name,
      p.avatar_url AS other_avatar_url, p.status AS other_status,
      p.status_mode AS other_status_mode,
      p.custom_status_text AS other_custom_status_text,
      p.custom_status_emoji AS other_custom_status_emoji,
      p.custom_status_expires_at AS other_custom_status_expires_at,
      COALESCE((SELECT MAX(lm.created_at) FROM messages lm WHERE lm.conversation_id = c.id), c.created_at) AS last_message_at,
      (SELECT fr.id FROM friend_requests fr WHERE fr.status = 'accepted' AND ((fr.sender_id = ? AND fr.receiver_id = other.user_id) OR (fr.sender_id = other.user_id AND fr.receiver_id = ?)) LIMIT 1) AS friend_request_id,
      EXISTS(SELECT 1 FROM pinned_conversations pc WHERE pc.user_id = ? AND pc.conversation_id = c.id) AS is_pinned,
      mine.muted AS muted
     FROM conversations c
     JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = ?
     JOIN conversation_members other ON other.conversation_id = c.id AND other.user_id <> ?
     JOIN profiles p ON p.id = other.user_id
     WHERE c.is_group = 0 AND c.server_id IS NULL
     ORDER BY is_pinned DESC, last_message_at DESC`,
    [userId, userId, userId, userId, userId],
  );
  return attachUnreadCounts(userId, rows);
}

export async function userGroupList(userId) {
  const [rows] = await readPool().execute(
    `SELECT c.id AS conversation_id, c.name, mine.role AS my_role,
      (SELECT COUNT(*) FROM conversation_members mc WHERE mc.conversation_id = c.id) AS member_count,
      COALESCE((SELECT MAX(lm.created_at) FROM messages lm WHERE lm.conversation_id = c.id), c.created_at) AS last_message_at,
      EXISTS(SELECT 1 FROM pinned_conversations pc WHERE pc.user_id = ? AND pc.conversation_id = c.id) AS is_pinned,
      mine.muted AS muted,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT('id', p.id, 'username', p.username, 'display_name', p.display_name, 'avatar_url', p.avatar_url))
         FROM conversation_members cm JOIN profiles p ON p.id = cm.user_id WHERE cm.conversation_id = c.id) AS member_previews
     FROM conversations c JOIN conversation_members mine ON mine.conversation_id = c.id AND mine.user_id = ?
     WHERE c.is_group = 1 AND c.server_id IS NULL
     ORDER BY is_pinned DESC, last_message_at DESC`,
    [userId, userId],
  );
  const mapped = rows.map((row) => ({ ...row, member_previews: typeof row.member_previews === 'string' ? JSON.parse(row.member_previews) : row.member_previews || [] }));
  return attachUnreadCounts(userId, mapped);
}

// One round trip for the sidebar: the DM and group lists always refresh
// together on every realtime burst, so fetching them separately doubled the
// request count on the hottest path in the app.
export async function userConversationLists(userId) {
  const [dms, groups] = await Promise.all([userDmList(userId), userGroupList(userId)]);
  return { dms, groups };
}

export async function createGroupChat(userId, name, memberIds) {
  if (!String(name || '').trim()) throw new Error('Group name is required.');
  const uniqueIds = [...new Set([userId, ...memberIds])];
  if (uniqueIds.length < 2) throw new Error('A group chat needs at least one other member.');
  if (uniqueIds.length > MAX_GROUP_MEMBERS) throw new Error(`Groups are limited to ${MAX_GROUP_MEMBERS} members.`);
  const connection = await pool.getConnection();
  const id = randomUUID();
  try {
    await connection.beginTransaction();
    const [profiles] = await connection.execute(`SELECT id FROM profiles WHERE id IN (${uniqueIds.map(() => '?').join(',')})`, uniqueIds);
    if (profiles.length !== uniqueIds.length) throw new Error('One or more group members do not exist.');
    for (const memberId of uniqueIds.filter((id) => id !== userId)) {
      const [friendship] = await connection.execute("SELECT 1 FROM friend_requests WHERE status = 'accepted' AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) LIMIT 1", [userId, memberId, memberId, userId]);
      if (!friendship.length) throw new Error('You can only add accepted friends to a group.');
      const [blocked] = await connection.execute('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [userId, memberId, memberId, userId]);
      if (blocked.length) throw new Error('A selected group member is unavailable.');
    }
    await connection.execute('INSERT INTO conversations (id, is_group, name, created_by) VALUES (?, ?, ?, ?)', [id, boolParam(true), String(name).trim(), userId]);
    for (const member of uniqueIds) await connection.execute('INSERT INTO conversation_members (id, conversation_id, user_id, role) VALUES (?, ?, ?, ?)', [randomUUID(), id, member, member === userId ? 'owner' : 'member']);
    await connection.commit();
    return id;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally { connection.release(); }
}

async function requireGroupAdmin(userId, conv, connection = pool) {
  const role = await groupRole(userId, conv, connection);
  if (!['owner', 'admin'].includes(role)) throw new Error('Group admin access required.');
  return role;
}

export async function renameGroup(userId, conv, name) {
  await requireGroupAdmin(userId, conv);
  await pool.execute('UPDATE conversations SET name = ? WHERE id = ? AND is_group = 1', [String(name).trim(), conv]);
  return null;
}

export async function addGroupMembers(userId, conv, userIds) {
  await requireGroupAdmin(userId, conv);
  const [existingRows] = await pool.execute('SELECT user_id FROM conversation_members WHERE conversation_id = ?', [conv]);
  const existing = new Set(existingRows.map((row) => row.user_id));
  const additions = [...new Set(userIds)].filter((id) => id !== userId && !existing.has(id));
  if (existing.size + additions.length > MAX_GROUP_MEMBERS) {
    throw new Error(`Groups are limited to ${MAX_GROUP_MEMBERS} members.`);
  }
  for (const member of additions) {
    const [friendship] = await pool.execute("SELECT 1 FROM friend_requests WHERE status = 'accepted' AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)) LIMIT 1", [userId, member, member, userId]);
    if (!friendship.length) throw new Error('You can only add accepted friends to a group.');
    const [blocked] = await pool.execute('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [userId, member, member, userId]);
    if (blocked.length) throw new Error('A selected group member is unavailable.');
    await pool.execute('INSERT IGNORE INTO conversation_members (id, conversation_id, user_id, role) VALUES (?, ?, ?, \'member\')', [randomUUID(), conv, member]);
  }
  return null;
}

export async function removeGroupMember(userId, conv, targetId) {
  const role = await requireGroupAdmin(userId, conv);
  if (targetId === userId && role === 'owner') throw new Error('Transfer ownership before leaving the group.');
  if (await groupRole(targetId, conv) === 'owner') throw new Error('Transfer ownership before removing the owner.');
  await pool.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [conv, targetId]);
  return null;
}

export async function setMemberRole(userId, conv, targetId, role) {
  const actorRole = await requireGroupAdmin(userId, conv);
  if (actorRole !== 'owner') throw new Error('Only the group owner can change roles.');
  if (!['admin', 'member'].includes(role)) throw new Error('Invalid group role.');
  await pool.execute('UPDATE conversation_members SET role = ? WHERE conversation_id = ? AND user_id = ? AND role <> \'owner\'', [role, conv, targetId]);
  return null;
}

export async function transferOwnership(userId, conv, targetId) {
  const actorRole = await requireGroupAdmin(userId, conv);
  if (actorRole !== 'owner') throw new Error('Only the group owner can transfer ownership.');
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [target] = await connection.execute('SELECT id FROM conversation_members WHERE conversation_id = ? AND user_id = ? FOR UPDATE', [conv, targetId]);
    if (!target.length) throw new Error('The new owner must be a group member.');
    await connection.execute("UPDATE conversation_members SET role = 'admin' WHERE conversation_id = ? AND user_id = ?", [conv, userId]);
    await connection.execute("UPDATE conversation_members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?", [conv, targetId]);
    await connection.commit();
    return null;
  } catch (error) { await connection.rollback(); throw error; }
  finally { connection.release(); }
}

export async function leaveGroup(userId, conv) {
  const role = await groupRole(userId, conv);
  if (role === 'owner') {
    // A sole-member group would be orphaned forever — let the owner delete it.
    const [members] = await pool.execute('SELECT COUNT(*) AS total FROM conversation_members WHERE conversation_id = ?', [conv]);
    if (Number(members[0]?.total || 0) > 1) throw new Error('Transfer ownership before leaving the group.');
    await pool.execute('DELETE FROM conversations WHERE id = ?', [conv]);
    return null;
  }
  await pool.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [conv, userId]);
  return null;
}
