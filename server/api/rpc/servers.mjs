import { randomUUID } from 'node:crypto';
import { pool, readPool, isPostgres } from '../../core/db.mjs';
import { boolParam } from './shared.mjs';
import { PERMISSIONS, DEFAULT_EVERYONE_PERMISSIONS, OWNER_PERMISSIONS, computeChannelPermissions, computeServerChannelPermissions, hasPerm, isServerOwner, computeServerPermissions } from './permissions.mjs';
import { getUnreadCounts } from '../../services/redis.mjs';

const newId = () => randomUUID();
const INVITE_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function inviteCode() {
  let code = '';
  for (let i = 0; i < 10; i++) code += INVITE_CODE_ALPHABET[Math.floor(Math.random() * INVITE_CODE_ALPHABET.length)];
  return code;
}

// Channel conversations need a conversation_members row per server member or
// the data API policies, media auth, unread counts, and notifications all
// treat the channel as inaccessible.
async function addChannelMember(channelId, userId, role = 'member', connection = pool) {
  await connection.execute(
    'INSERT IGNORE INTO conversation_members (id, conversation_id, user_id, role) VALUES (?, ?, ?, ?)',
    [newId(), channelId, userId, role],
  );
}

async function syncChannelMembers(channelId, serverId, connection = pool) {
  const [members] = await connection.execute('SELECT user_id FROM server_members WHERE server_id = ?', [serverId]);
  for (const m of members) await addChannelMember(channelId, m.user_id, 'member', connection);
}

async function addMemberToAllChannels(serverId, userId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ? AND kind = 'channel'",
    [serverId],
  );
  for (const ch of channels) await addChannelMember(ch.id, userId, 'member', connection);
}

async function removeMemberFromAllChannels(serverId, userId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ? AND kind = 'channel'",
    [serverId],
  );
  for (const ch of channels) {
    await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [ch.id, userId]);
  }
}

async function requireMembership(userId, serverId, connection = pool) {
  const [rows] = await connection.execute(
    'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  if (!rows.length) throw new Error('You are not a member of this server.');
}

// Discord-style audit trail. Fire-and-forget: a logging failure must never
// break the operation it records.
function audit(userId, serverId, action, targetType = null, targetId = null, details = null) {
  pool.execute(
    'INSERT INTO server_audit_log (id, server_id, actor_id, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [newId(), serverId, userId, action, targetType, targetId, details ? JSON.stringify(details) : null],
  ).catch(() => {});
}

// --- Server CRUD -------------------------------------------------------------

export async function createServer(userId, name, iconUrl = null) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Server name is required.');
  if (cleanName.length > 100) throw new Error('Server name is too long.');

  const connection = await pool.getConnection();
  const serverId = newId();
  const channelId = newId();
  const categoryId = newId();
  try {
    await connection.beginTransaction();
    await connection.execute(
      'INSERT INTO servers (id, name, icon_url, owner_id) VALUES (?, ?, ?, ?)',
      [serverId, cleanName, iconUrl, userId],
    );
    await connection.execute(
      'INSERT INTO server_members (id, server_id, user_id) VALUES (?, ?, ?)',
      [newId(), serverId, userId],
    );
    // @everyone role seeded with the chat baseline; the owner bypasses checks.
    await connection.execute(
      `INSERT INTO server_roles (id, server_id, name, permissions, position, is_everyone)
       VALUES (?, ?, '@everyone', ?, 0, TRUE)`,
      [newId(), serverId, String(DEFAULT_EVERYONE_PERMISSIONS)],
    );
    // Default "Text Channels" category + #general inside it (Discord parity —
    // a server never starts with a loose, uncategorized channel).
    await connection.execute(
      'INSERT INTO server_categories (id, server_id, name, position) VALUES (?, ?, ?, 0)',
      [categoryId, serverId, 'Text Channels'],
    );
    await connection.execute(
      `INSERT INTO conversations (id, is_group, name, created_by, server_id, category_id, kind, position, topic)
       VALUES (?, FALSE, 'general', ?, ?, ?, 'channel', 0, 'General discussion')`,
      [channelId, userId, serverId, categoryId],
    );
    await addChannelMember(channelId, userId, 'owner', connection);
    await connection.commit();
    audit(userId, serverId, 'server.create', 'server', serverId, { name: cleanName });
    // Include the rail summary so clients can render the new server
    // immediately instead of refetching listMyServers after creating it.
    return {
      server_id: serverId,
      channel_id: channelId,
      server: {
        id: serverId,
        name: cleanName,
        icon_url: iconUrl,
        banner_url: null,
        owner_id: userId,
        created_at: new Date().toISOString(),
        joined_at: new Date().toISOString(),
        nickname: null,
        member_count: 1,
      },
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function listMyServers(userId) {
  const [rows] = await readPool().execute(
    `SELECT s.id, s.name, s.icon_url, s.banner_url, s.owner_id, s.created_at,
       sm.joined_at, sm.nickname,
       COALESCE(mc.member_count, 0) AS member_count
     FROM servers s
     JOIN server_members sm ON sm.server_id = s.id AND sm.user_id = ?
     LEFT JOIN (
       SELECT server_id, COUNT(*) AS member_count FROM server_members GROUP BY server_id
     ) mc ON mc.server_id = s.id
     ORDER BY s.created_at ASC`,
    [userId],
  );
  return rows;
}

export async function getServer(userId, serverId) {
  // Membership + all reads are independent — fan out concurrently instead of
  // six sequential round trips. computeServerPermissions re-checks membership
  // only on the non-owner path, which is still one cheap indexed probe.
  const [servers, members, roles, myRoles, memberRoles, isOwner] = await Promise.all([
    readPool().execute('SELECT * FROM servers WHERE id = ?', [serverId]).then(([r]) => r),
    readPool().execute(
      `SELECT sm.user_id, sm.nickname, sm.joined_at, p.username, p.display_name, p.avatar_url
       FROM server_members sm JOIN profiles p ON p.id = sm.user_id
       WHERE sm.server_id = ? ORDER BY sm.joined_at ASC`,
      [serverId],
    ).then(([r]) => r),
    readPool().execute(
      'SELECT * FROM server_roles WHERE server_id = ? ORDER BY position ASC',
      [serverId],
    ).then(([r]) => r),
    readPool().execute(
      'SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?',
      [serverId, userId],
    ).then(([r]) => r),
    readPool().execute(
      'SELECT user_id, role_id FROM server_member_roles WHERE server_id = ?',
      [serverId],
    ).then(([r]) => r),
    isServerOwner(userId, serverId, readPool()),
  ]);
  if (!servers.length) throw new Error('Server not found.');
  const isMember = members.some((m) => m.user_id === userId);
  if (!isMember) throw new Error('You are not a member of this server.');
  const rolesByUser = new Map();
  for (const mr of memberRoles) {
    if (!rolesByUser.has(mr.user_id)) rolesByUser.set(mr.user_id, []);
    rolesByUser.get(mr.user_id).push(mr.role_id);
  }
  return {
    server: servers[0],
    members: members.map((m) => ({ ...m, role_ids: rolesByUser.get(m.user_id) || [] })),
    roles: roles.map((r) => ({ ...r, permissions: String(r.permissions) })),
    my_role_ids: myRoles.map((r) => r.role_id),
    is_owner: isOwner,
    my_permissions: String(isOwner ? OWNER_PERMISSIONS : await computeServerPermissions(userId, serverId, readPool())),
  };
}

export async function updateServer(userId, serverId, fields) {
  const isOwner = await isServerOwner(userId, serverId);
  // Discord parity: anyone with Manage Server (e.g. a delegated Admin role)
  // can edit name/icon/banner — only deletion stays owner-only.
  if (!isOwner) {
    const bits = await computeServerPermissions(userId, serverId);
    if (!hasPerm(bits, PERMISSIONS.MANAGE_GUILD)) {
      throw new Error('You need Manage Server to update the server.');
    }
  }
  const sets = [];
  const args = [];
  if (fields.name !== undefined) {
    const name = String(fields.name || '').trim();
    if (!name || name.length > 100) throw new Error('Invalid server name.');
    sets.push('name = ?'); args.push(name);
  }
  if (fields.icon_url !== undefined) { sets.push('icon_url = ?'); args.push(fields.icon_url); }
  if (fields.banner_url !== undefined) { sets.push('banner_url = ?'); args.push(fields.banner_url); }
  if (!sets.length) return null;
  sets.push('updated_at = CURRENT_TIMESTAMP(3)');
  args.push(serverId);
  await pool.execute(`UPDATE servers SET ${sets.join(', ')} WHERE id = ?`, args);
  audit(userId, serverId, 'server.update', 'server', serverId, { fields: Object.keys(fields) });
  return null;
}

export async function deleteServer(userId, serverId) {
  const isOwner = await isServerOwner(userId, serverId);
  if (!isOwner) throw new Error('Only the server owner can delete the server.');
  // Channel conversations cascade to messages/members/overwrites via FK.
  await pool.execute("DELETE FROM conversations WHERE server_id = ?", [serverId]);
  await pool.execute('DELETE FROM servers WHERE id = ?', [serverId]);
  return null;
}

// --- Channels & categories ---------------------------------------------------

export async function listServerChannels(userId, serverId) {
  await requireMembership(userId, serverId);
  const [categoriesRaw, channelsRaw] = await Promise.all([
    readPool().execute(
      'SELECT * FROM server_categories WHERE server_id = ? ORDER BY position ASC, created_at ASC',
      [serverId],
    ).then(([rows]) => rows),
    readPool().execute(
      `SELECT c.id, c.name, c.topic, c.category_id, c.position, c.kind, c.thread_parent_message_id, c.server_id,
         COALESCE((SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id = c.id), c.created_at) AS last_message_at
       FROM conversations c
       WHERE c.server_id = ? AND c.kind = 'channel'
       ORDER BY c.position ASC, c.created_at ASC`,
      [serverId],
    ).then(([rows]) => rows),
  ]);
  const categories = categoriesRaw;
  const channels = channelsRaw;
  // Unread scoped to this server's channels + batched permissions, concurrently.
  const [unread, permMap] = await Promise.all([
    getUnreadCounts(userId, channels.map((ch) => ch.id)).catch(() => ({})),
    computeServerChannelPermissions(
      userId, serverId, channels.map((ch) => ch.id), readPool(),
    ).catch(() => new Map()),
  ]);
  const withPerms = channels.map((ch) => ({
    ...ch,
    unread_count: Number(unread[String(ch.id)] || 0),
    permissions: String(permMap.get(ch.id) ?? 0n),
  }));
  return { categories, channels: withPerms };
}

export async function createChannel(userId, serverId, name, options = {}) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to create channels.');
  const cleanName = String(name || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-_]/g, '');
  if (!cleanName) throw new Error('Channel name is required.');
  if (cleanName.length > 100) throw new Error('Channel name is too long.');

  const connection = await pool.getConnection();
  const id = newId();
  try {
    await connection.beginTransaction();
    const [posRows] = await connection.execute(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM conversations WHERE server_id = ? AND kind = \'channel\'',
      [serverId],
    );
    await connection.execute(
      `INSERT INTO conversations (id, is_group, name, created_by, server_id, category_id, kind, position, topic)
       VALUES (?, FALSE, ?, ?, ?, ?, 'channel', ?, ?)`,
      [id, cleanName, userId, serverId, options.category_id || null, Number(posRows[0].next_pos), options.topic ? String(options.topic).slice(0, 1024) : null],
    );
    await syncChannelMembers(id, serverId, connection);
    await connection.commit();
    audit(userId, serverId, 'channel.create', 'channel', id, { name: cleanName });
    return id;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function updateChannel(userId, channelId, fields) {
  const [convRows] = await pool.execute('SELECT server_id, name FROM conversations WHERE id = ? AND kind = \'channel\'', [channelId]);
  const serverId = convRows[0]?.server_id;
  if (!serverId) throw new Error('Channel not found.');
  const channelName = convRows[0].name;
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to edit channels.');

  const sets = [];
  const args = [];
  if (fields.name !== undefined) {
    const name = String(fields.name || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-_]/g, '');
    if (!name || name.length > 100) throw new Error('Invalid channel name.');
    sets.push('name = ?'); args.push(name);
  }
  if (fields.topic !== undefined) { sets.push('topic = ?'); args.push(fields.topic ? String(fields.topic).slice(0, 1024) : null); }
  if (fields.category_id !== undefined) { sets.push('category_id = ?'); args.push(fields.category_id || null); }
  if (fields.position !== undefined) { sets.push('position = ?'); args.push(Number(fields.position) || 0); }
  if (!sets.length) return null;
  sets.push('updated_at = CURRENT_TIMESTAMP(3)');
  args.push(channelId);
  await pool.execute(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`, args);
  audit(userId, serverId, 'channel.update', 'channel', channelId, { name: channelName, fields: Object.keys(fields) });
  return null;
}

export async function deleteChannel(userId, channelId) {
  const [convRows] = await pool.execute('SELECT server_id, name FROM conversations WHERE id = ? AND kind = \'channel\'', [channelId]);
  const serverId = convRows[0]?.server_id;
  if (!serverId) throw new Error('Channel not found.');
  const channelName = convRows[0].name;
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to delete channels.');
  const [countRows] = await pool.execute(
    "SELECT COUNT(*) AS n FROM conversations WHERE server_id = ? AND kind = 'channel'",
    [serverId],
  );
  if (Number(countRows[0].n) <= 1) throw new Error('A server needs at least one channel.');
  await pool.execute('DELETE FROM conversations WHERE id = ?', [channelId]);
  audit(userId, serverId, 'channel.delete', 'channel', channelId, { name: channelName });
  return null;
}

export async function createCategory(userId, serverId, name) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to create categories.');
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 100) throw new Error('Invalid category name.');
  const [posRows] = await pool.execute(
    'SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM server_categories WHERE server_id = ?',
    [serverId],
  );
  const id = newId();
  await pool.execute(
    'INSERT INTO server_categories (id, server_id, name, position) VALUES (?, ?, ?, ?)',
    [id, serverId, cleanName, Number(posRows[0].next_pos)],
  );
  audit(userId, serverId, 'category.create', 'category', id, { name: cleanName });
  return id;
}

export async function updateCategory(userId, categoryId, fields) {
  const [catRows] = await pool.execute('SELECT server_id, name FROM server_categories WHERE id = ?', [categoryId]);
  if (!catRows.length) throw new Error('Category not found.');
  const bits = await computeServerPermissions(userId, catRows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to edit categories.');
  const sets = [];
  const args = [];
  if (fields.name !== undefined) {
    const name = String(fields.name || '').trim();
    if (!name || name.length > 100) throw new Error('Invalid category name.');
    sets.push('name = ?'); args.push(name);
  }
  if (fields.position !== undefined) { sets.push('position = ?'); args.push(Number(fields.position) || 0); }
  if (!sets.length) return null;
  args.push(categoryId);
  await pool.execute(`UPDATE server_categories SET ${sets.join(', ')} WHERE id = ?`, args);
  audit(userId, catRows[0].server_id, 'category.update', 'category', categoryId, { name: catRows[0].name, fields: Object.keys(fields) });
  return null;
}

export async function deleteCategory(userId, categoryId) {
  const [catRows] = await pool.execute('SELECT server_id, name FROM server_categories WHERE id = ?', [categoryId]);
  if (!catRows.length) throw new Error('Category not found.');
  const bits = await computeServerPermissions(userId, catRows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to delete categories.');
  // Channels fall back to uncategorized rather than being deleted.
  await pool.execute('UPDATE conversations SET category_id = NULL WHERE category_id = ?', [categoryId]);
  await pool.execute('DELETE FROM server_categories WHERE id = ?', [categoryId]);
  audit(userId, catRows[0].server_id, 'category.delete', 'category', categoryId, { name: catRows[0].name });
  return null;
}

// Persist a full channel/category layout in one transaction. `categories` is
// the ordered list of {id, channelIds[]} groups (highest first); channels not
// listed under any category land in the uncategorized bucket. Positions are
// renumbered per scope: categories by group order, channels by their order
// within (category, then global creation order as tiebreak is not needed —
// the client sends the exact intended sequence). Every id is validated to
// belong to this server; duplicates/unknown ids reject the whole batch.
export async function reorderServerLayout(userId, serverId, layout) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to reorder channels.');

  const groups = Array.isArray(layout?.categories) ? layout.categories : [];
  const uncategorizedIds = Array.isArray(layout?.uncategorized) ? layout.uncategorized.map(String) : [];

  const categoryIds = [];
  const channelAssignments = []; // {id, categoryId, position}
  const seenChannels = new Set();
  const seenCategories = new Set();

  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi] || {};
    const catId = group.id ? String(group.id) : null;
    if (catId) {
      if (seenCategories.has(catId)) throw new Error('Duplicate category in layout.');
      seenCategories.add(catId);
      categoryIds.push(catId);
    }
    const ids = Array.isArray(group.channels) ? group.channels : [];
    for (let ci = 0; ci < ids.length; ci++) {
      const chId = String(ids[ci]);
      if (seenChannels.has(chId)) throw new Error('Duplicate channel in layout.');
      seenChannels.add(chId);
      channelAssignments.push({ id: chId, categoryId: catId, position: ci });
    }
  }
  for (let ci = 0; ci < uncategorizedIds.length; ci++) {
    const chId = uncategorizedIds[ci];
    if (seenChannels.has(chId)) throw new Error('Duplicate channel in layout.');
    seenChannels.add(chId);
    channelAssignments.push({ id: chId, categoryId: null, position: ci });
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    // Validate ownership in bulk — every id must belong to this server.
    if (categoryIds.length) {
      const [catRows] = await connection.execute(
        `SELECT id FROM server_categories WHERE server_id = ? AND id IN (${categoryIds.map(() => '?').join(',')})`,
        [serverId, ...categoryIds],
      );
      if (catRows.length !== categoryIds.length) throw new Error('One or more categories are invalid for this server.');
    }
    if (channelAssignments.length) {
      const ids = channelAssignments.map((a) => a.id);
      const [chRows] = await connection.execute(
        `SELECT id FROM conversations WHERE server_id = ? AND kind = 'channel' AND id IN (${ids.map(() => '?').join(',')})`,
        [serverId, ...ids],
      );
      if (chRows.length !== ids.length) throw new Error('One or more channels are invalid for this server.');
    }
    // Category positions: group order, 0-based.
    for (let i = 0; i < categoryIds.length; i++) {
      await connection.execute(
        'UPDATE server_categories SET position = ? WHERE id = ? AND server_id = ?',
        [i, categoryIds[i], serverId],
      );
    }
    // Channel category + position. Positions are scoped per category by the
    // client (order within group), matching how the sidebar sorts.
    for (const a of channelAssignments) {
      await connection.execute(
        'UPDATE conversations SET category_id = ?, position = ? WHERE id = ? AND server_id = ?',
        [a.categoryId, a.position, a.id, serverId],
      );
    }
    await connection.commit();
    audit(userId, serverId, 'channel.reorder', 'server', serverId, {
      categories: categoryIds.length,
      channels: channelAssignments.length,
    });
    return null;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// --- Invites & membership ----------------------------------------------------

export async function createInvite(userId, serverId, channelId = null, options = {}) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.CREATE_INSTANT_INVITE)) throw new Error('You need Create Invite to make invites.');
  if (channelId) {
    const [ch] = await pool.execute("SELECT 1 FROM conversations WHERE id = ? AND server_id = ? AND kind = 'channel'", [channelId, serverId]);
    if (!ch.length) throw new Error('Channel not found in this server.');
  }
  let code = inviteCode();
  for (let attempt = 0; attempt < 5; attempt++) {
    const [existing] = await pool.execute('SELECT 1 FROM server_invites WHERE code = ? LIMIT 1', [code]);
    if (!existing.length) break;
    code = inviteCode();
  }
  const id = newId();
  const maxUses = options.max_uses != null ? Math.max(1, Math.min(1000, Number(options.max_uses))) : null;
  const expiresAt = options.expires_in_hours != null
    ? new Date(Date.now() + Math.max(1, Math.min(8760, Number(options.expires_in_hours))) * 3600_000)
    : null;
  await pool.execute(
    `INSERT INTO server_invites (id, server_id, channel_id, code, max_uses, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, serverId, channelId, code, maxUses, expiresAt, userId],
  );
  audit(userId, serverId, 'invite.create', 'invite', id, { code });
  return { id, code, channel_id: channelId, max_uses: maxUses, expires_at: expiresAt };
}

export async function listInvites(userId, serverId) {
  await requireMembership(userId, serverId);
  const [rows] = await readPool().execute(
    `SELECT i.id, i.code, i.channel_id, i.uses, i.max_uses, i.expires_at, i.created_at, c.name AS channel_name
     FROM server_invites i LEFT JOIN conversations c ON c.id = i.channel_id
     WHERE i.server_id = ? ORDER BY i.created_at DESC`,
    [serverId],
  );
  return rows;
}

export async function revokeInvite(userId, inviteId) {
  const [rows] = await pool.execute('SELECT server_id, created_by FROM server_invites WHERE id = ?', [inviteId]);
  if (!rows.length) throw new Error('Invite not found.');
  const { server_id: serverId, created_by: createdBy } = rows[0];
  const isOwner = await isServerOwner(userId, serverId);
  if (!isOwner && createdBy !== userId) throw new Error('You cannot revoke this invite.');
  await pool.execute('DELETE FROM server_invites WHERE id = ?', [inviteId]);
  audit(userId, serverId, 'invite.delete', 'invite', inviteId);
  return null;
}

export async function joinServerByCode(userId, code, channelId = null) {
  const clean = String(code || '').trim();
  if (!clean) throw new Error('Invite code is required.');
  const [invites] = await pool.execute('SELECT * FROM server_invites WHERE code = ?', [clean]);
  const invite = invites[0];
  if (!invite) throw new Error('Invite not found or expired.');
  if (invite.max_uses != null && invite.uses >= invite.max_uses) throw new Error('This invite has reached its use limit.');
  if (invite.expires_at && new Date(invite.expires_at) < new Date()) throw new Error('This invite has expired.');

  const serverId = invite.server_id;
  const [existing] = await pool.execute(
    'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  if (existing.length) return { server_id: serverId, already_member: true };

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      'INSERT INTO server_members (id, server_id, user_id) VALUES (?, ?, ?)',
      [newId(), serverId, userId],
    );
    await connection.execute('UPDATE server_invites SET uses = uses + 1 WHERE id = ?', [invite.id]);
    await addMemberToAllChannels(serverId, userId, connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const targetChannel = channelId || invite.channel_id;
  audit(userId, serverId, 'member.join', 'member', userId);
  return { server_id: serverId, channel_id: targetChannel, already_member: false };
}

export async function leaveServer(userId, serverId) {
  const isOwner = await isServerOwner(userId, serverId);
  if (isOwner) {
    const [countRows] = await pool.execute('SELECT COUNT(*) AS n FROM server_members WHERE server_id = ?', [serverId]);
    if (Number(countRows[0].n) > 1) throw new Error('Transfer ownership before leaving the server.');
    await pool.execute('DELETE FROM servers WHERE id = ?', [serverId]);
    return null;
  }
  await requireMembership(userId, serverId);
  await removeMemberFromAllChannels(serverId, userId);
  await pool.execute('DELETE FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, userId]);
  await pool.execute('DELETE FROM server_members WHERE server_id = ? AND user_id = ?', [serverId, userId]);
  audit(userId, serverId, 'member.leave', 'member', userId);
  return null;
}

// --- Roles & members ---------------------------------------------------------

export async function createRole(userId, serverId, name, options = {}) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to create roles.');
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 100) throw new Error('Invalid role name.');
  const [posRows] = await pool.execute(
    'SELECT COALESCE(MAX(position), 0) + 1 AS next_pos FROM server_roles WHERE server_id = ? AND is_everyone = FALSE',
    [serverId],
  );
  const id = newId();
  await pool.execute(
    `INSERT INTO server_roles (id, server_id, name, color, permissions, position, hoist, mentionable)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, serverId, cleanName, options.color || null, String(options.permissions || 0), Number(posRows[0].next_pos),
     boolParam(!!options.hoist), boolParam(!!options.mentionable)],
  );
  audit(userId, serverId, 'role.create', 'role', id, { name: cleanName });
  return id;
}

export async function updateRole(userId, roleId, fields) {
  const [roleRows] = await pool.execute('SELECT server_id, name FROM server_roles WHERE id = ?', [roleId]);
  if (!roleRows.length) throw new Error('Role not found.');
  const bits = await computeServerPermissions(userId, roleRows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit roles.');
  const sets = [];
  const args = [];
  if (fields.name !== undefined) {
    const name = String(fields.name || '').trim();
    if (!name || name.length > 100) throw new Error('Invalid role name.');
    sets.push('name = ?'); args.push(name);
  }
  if (fields.color !== undefined) { sets.push('color = ?'); args.push(fields.color || null); }
  if (fields.permissions !== undefined) { sets.push('permissions = ?'); args.push(String(BigInt(fields.permissions || 0))); }
  if (fields.hoist !== undefined) { sets.push('hoist = ?'); args.push(boolParam(!!fields.hoist)); }
  if (fields.mentionable !== undefined) { sets.push('mentionable = ?'); args.push(boolParam(!!fields.mentionable)); }
  if (fields.position !== undefined) { sets.push('position = ?'); args.push(Number(fields.position) || 0); }
  if (!sets.length) return null;
  args.push(roleId);
  await pool.execute(`UPDATE server_roles SET ${sets.join(', ')} WHERE id = ?`, args);
  audit(userId, roleRows[0].server_id, 'role.update', 'role', roleId, { name: roleRows[0].name, fields: Object.keys(fields) });
  return null;
}

export async function deleteRole(userId, roleId) {
  const [roleRows] = await pool.execute('SELECT server_id, is_everyone, name FROM server_roles WHERE id = ?', [roleId]);
  if (!roleRows.length) throw new Error('Role not found.');
  if (roleRows[0].is_everyone) throw new Error('The @everyone role cannot be deleted.');
  const bits = await computeServerPermissions(userId, roleRows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to delete roles.');
  await pool.execute('DELETE FROM server_roles WHERE id = ?', [roleId]);
  audit(userId, roleRows[0].server_id, 'role.delete', 'role', roleId, { name: roleRows[0].name });
  return null;
}

// roleIdsOrderedHighestFirst: custom roles only, highest priority first.
// Assigns descending positions (index 0 → N, last → 1); @everyone stays at 0.
export async function reorderServerRoles(userId, serverId, roleIdsOrderedHighestFirst) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit roles.');

  const ids = Array.isArray(roleIdsOrderedHighestFirst)
    ? roleIdsOrderedHighestFirst.map((id) => String(id || '').trim()).filter(Boolean)
    : [];
  if (new Set(ids).size !== ids.length) throw new Error('Role list contains duplicates.');

  const [customRoles] = await pool.execute(
    'SELECT id FROM server_roles WHERE server_id = ? AND is_everyone = FALSE',
    [serverId],
  );
  const expected = new Set(customRoles.map((r) => r.id));
  if (ids.length !== expected.size) throw new Error('Role list must include every custom role exactly once.');
  for (const id of ids) {
    if (!expected.has(id)) throw new Error('One or more roles are invalid for this server.');
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    for (let i = 0; i < ids.length; i++) {
      const position = ids.length - i;
      await connection.execute(
        'UPDATE server_roles SET position = ? WHERE id = ? AND server_id = ? AND is_everyone = FALSE',
        [position, ids[i], serverId],
      );
    }
    await connection.execute(
      'UPDATE server_roles SET position = 0 WHERE server_id = ? AND is_everyone = TRUE',
      [serverId],
    );
    await connection.commit();
    audit(userId, serverId, 'role.reorder', 'server', serverId, { role_ids: ids });
    return null;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function setMemberRoles(userId, serverId, targetUserId, roleIds) {
  await requireMembership(userId, serverId);
  const actorBits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(actorBits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to change roles.');
  if (!(await isServerOwner(userId, serverId)) && targetUserId !== userId) {
    // Non-owners cannot modify the owner's roles.
    if (await isServerOwner(targetUserId, serverId)) throw new Error('Cannot change the owner\'s roles.');
  }
  const ids = [...new Set(roleIds || [])];
  if (ids.length) {
    const [valid] = await pool.execute(
      `SELECT id FROM server_roles WHERE server_id = ? AND is_everyone = FALSE AND id IN (${ids.map(() => '?').join(',')})`,
      [serverId, ...ids],
    );
    if (valid.length !== ids.length) throw new Error('One or more roles are invalid for this server.');
  }
  await pool.execute('DELETE FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  for (const roleId of ids) {
    await pool.execute(
      'INSERT INTO server_member_roles (id, server_id, user_id, role_id) VALUES (?, ?, ?, ?)',
      [newId(), serverId, targetUserId, roleId],
    );
  }
  audit(userId, serverId, 'member.roles_update', 'member', targetUserId, { role_ids: ids });
  return null;
}

export async function kickMember(userId, serverId, targetUserId) {
  if (await isServerOwner(targetUserId, serverId)) throw new Error('Cannot kick the server owner.');
  const actorBits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(actorBits, PERMISSIONS.KICK_MEMBERS) && !(await isServerOwner(userId, serverId))) {
    throw new Error('You need Kick Members to remove members.');
  }
  await requireMembership(targetUserId, serverId);
  await removeMemberFromAllChannels(serverId, targetUserId);
  await pool.execute('DELETE FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  await pool.execute('DELETE FROM server_members WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  audit(userId, serverId, 'member.kick', 'member', targetUserId);
  return null;
}

export async function setMemberNickname(userId, serverId, targetUserId, nickname) {
  const bits = await computeServerPermissions(userId, serverId);
  const canManage = hasPerm(bits, PERMISSIONS.MANAGE_NICKNAMES);
  if (targetUserId !== userId && !canManage) throw new Error('You cannot change this nickname.');
  await requireMembership(userId, serverId);
  if (targetUserId !== userId) await requireMembership(targetUserId, serverId);
  const clean = nickname == null ? null : String(nickname).trim().slice(0, 80) || null;
  await pool.execute(
    'UPDATE server_members SET nickname = ? WHERE server_id = ? AND user_id = ?',
    [clean, serverId, targetUserId],
  );
  if (targetUserId !== userId) {
    audit(userId, serverId, 'member.nickname_update', 'member', targetUserId, { nickname: clean });
  }
  return null;
}

export async function transferOwnership(userId, serverId, targetUserId) {
  if (!(await isServerOwner(userId, serverId))) throw new Error('Only the owner can transfer ownership.');
  await requireMembership(targetUserId, serverId);
  await pool.execute('UPDATE servers SET owner_id = ? WHERE id = ?', [targetUserId, serverId]);
  audit(userId, serverId, 'ownership.transfer', 'member', targetUserId);
  return null;
}

// --- Channel overwrites -------------------------------------------------------

export async function setChannelOverwrite(userId, channelId, target, allow, deny) {
  const [convRows] = await pool.execute('SELECT server_id FROM conversations WHERE id = ? AND kind = \'channel\'', [channelId]);
  const serverId = convRows[0]?.server_id;
  if (!serverId) throw new Error('Channel not found.');
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit permissions.');

  const isRole = !!target.role_id;
  const targetId = isRole ? target.role_id : target.member_id;
  if (isRole) {
    const [role] = await pool.execute('SELECT 1 FROM server_roles WHERE id = ? AND server_id = ? AND is_everyone = FALSE', [targetId, serverId]);
    if (!role.length) throw new Error('Role not found.');
  } else {
    await requireMembership(targetId, serverId);
  }

  const allowBits = BigInt(allow || 0);
  const denyBits = BigInt(deny || 0);
  if (allowBits & denyBits) throw new Error('A permission cannot be both allowed and denied.');

  const [existing] = await pool.execute(
    'SELECT id FROM channel_overwrites WHERE conversation_id = ? AND ' + (isRole ? 'role_id = ?' : 'member_id = ?'),
    isRole ? [channelId, targetId] : [channelId, targetId],
  );
  if (existing.length) {
    await pool.execute('UPDATE channel_overwrites SET allow = ?, deny = ? WHERE id = ?', [String(allowBits), String(denyBits), existing[0].id]);
  } else {
    await pool.execute(
      'INSERT INTO channel_overwrites (id, conversation_id, role_id, member_id, allow, deny) VALUES (?, ?, ?, ?, ?, ?)',
      [newId(), channelId, isRole ? targetId : null, isRole ? null : targetId, String(allowBits), String(denyBits)],
    );
  }

  // Re-sync conversation_members for this channel so the data-API policies
  // reflect the new visibility immediately.
  await resyncChannelMembers(channelId, serverId);
  audit(userId, serverId, 'channel.permission_update', 'channel', channelId, { target });
  return null;
}

export async function listChannelOverwrites(userId, channelId) {
  const [convRows] = await readPool().execute('SELECT server_id FROM conversations WHERE id = ? AND kind = \'channel\'', [channelId]);
  const serverId = convRows[0]?.server_id;
  if (!serverId) throw new Error('Channel not found.');
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to view permissions.');
  const [rows] = await readPool().execute(
    `SELECT o.id, o.role_id, o.member_id, o.allow, o.deny,
       r.name AS role_name, r.color AS role_color,
       p.username AS member_username, p.display_name AS member_display_name, p.avatar_url AS member_avatar_url
     FROM channel_overwrites o
     LEFT JOIN server_roles r ON r.id = o.role_id
     LEFT JOIN profiles p ON p.id = o.member_id
     WHERE o.conversation_id = ?
     ORDER BY o.created_at ASC`,
    [channelId],
  );
  return rows.map((r) => ({
    ...r,
    allow: String(r.allow),
    deny: String(r.deny),
  }));
}

export async function deleteChannelOverwrite(userId, overwriteId) {
  const [rows] = await pool.execute(
    `SELECT o.conversation_id, c.server_id FROM channel_overwrites o
     JOIN conversations c ON c.id = o.conversation_id WHERE o.id = ?`,
    [overwriteId],
  );
  if (!rows.length) throw new Error('Overwrite not found.');
  const bits = await computeServerPermissions(userId, rows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit permissions.');
  await pool.execute('DELETE FROM channel_overwrites WHERE id = ?', [overwriteId]);
  await resyncChannelMembers(rows[0].conversation_id, rows[0].server_id);
  audit(userId, rows[0].server_id, 'channel.permission_update', 'channel', rows[0].conversation_id, { overwrite_id: overwriteId, removed: true });
  return null;
}

async function resyncChannelMembers(channelId, serverId, connection = pool) {
  const [members] = await connection.execute('SELECT user_id FROM server_members WHERE server_id = ?', [serverId]);
  const allowed = new Set();
  for (const m of members) {
    const bits = await computeChannelPermissions(m.user_id, channelId, connection);
    if (hasPerm(bits, PERMISSIONS.VIEW_CHANNEL)) allowed.add(m.user_id);
  }
  const [existing] = await connection.execute('SELECT user_id FROM conversation_members WHERE conversation_id = ?', [channelId]);
  for (const row of existing) {
    if (!allowed.has(row.user_id)) {
      await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [channelId, row.user_id]);
    }
  }
  for (const userId of allowed) await addChannelMember(channelId, userId, 'member', connection);
}

// --- Category overwrites ------------------------------------------------------
// Same contract as channel overwrites, scoped to a category. Applied to every
// channel in the category before channel-level overwrites. After any change,
// channel membership is resynced for every channel in the category so data
// API policies reflect visibility immediately.

async function resyncCategoryMembers(categoryId, serverId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ? AND category_id = ? AND kind = 'channel'",
    [serverId, categoryId],
  );
  for (const ch of channels) await resyncChannelMembers(ch.id, serverId, connection);
}

export async function setCategoryOverwrite(userId, categoryId, target, allow, deny) {
  const [catRows] = await pool.execute('SELECT server_id, name FROM server_categories WHERE id = ?', [categoryId]);
  const serverId = catRows[0]?.server_id;
  if (!serverId) throw new Error('Category not found.');
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit permissions.');

  const isRole = !!target.role_id;
  const targetId = isRole ? target.role_id : target.member_id;
  if (isRole) {
    const [role] = await pool.execute('SELECT 1 FROM server_roles WHERE id = ? AND server_id = ? AND is_everyone = FALSE', [targetId, serverId]);
    if (!role.length) throw new Error('Role not found.');
  } else {
    await requireMembership(targetId, serverId);
  }

  const allowBits = BigInt(allow || 0);
  const denyBits = BigInt(deny || 0);
  if (allowBits & denyBits) throw new Error('A permission cannot be both allowed and denied.');

  const [existing] = await pool.execute(
    'SELECT id FROM server_category_overwrites WHERE category_id = ? AND ' + (isRole ? 'role_id = ?' : 'member_id = ?'),
    [categoryId, targetId],
  );
  if (existing.length) {
    await pool.execute('UPDATE server_category_overwrites SET allow = ?, deny = ? WHERE id = ?', [String(allowBits), String(denyBits), existing[0].id]);
  } else {
    await pool.execute(
      'INSERT INTO server_category_overwrites (id, category_id, role_id, member_id, allow, deny) VALUES (?, ?, ?, ?, ?, ?)',
      [newId(), categoryId, isRole ? targetId : null, isRole ? null : targetId, String(allowBits), String(denyBits)],
    );
  }

  await resyncCategoryMembers(categoryId, serverId);
  audit(userId, serverId, 'category.permission_update', 'category', categoryId, { target });
  return null;
}

export async function listCategoryOverwrites(userId, categoryId) {
  const [catRows] = await readPool().execute('SELECT server_id FROM server_categories WHERE id = ?', [categoryId]);
  const serverId = catRows[0]?.server_id;
  if (!serverId) throw new Error('Category not found.');
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to view permissions.');
  const [rows] = await readPool().execute(
    `SELECT o.id, o.role_id, o.member_id, o.allow, o.deny,
       r.name AS role_name, r.color AS role_color,
       p.username AS member_username, p.display_name AS member_display_name, p.avatar_url AS member_avatar_url
     FROM server_category_overwrites o
     LEFT JOIN server_roles r ON r.id = o.role_id
     LEFT JOIN profiles p ON p.id = o.member_id
     WHERE o.category_id = ?
     ORDER BY o.created_at ASC`,
    [categoryId],
  );
  return rows.map((r) => ({
    ...r,
    allow: String(r.allow),
    deny: String(r.deny),
  }));
}

export async function deleteCategoryOverwrite(userId, overwriteId) {
  const [rows] = await pool.execute(
    `SELECT o.category_id, c.server_id FROM server_category_overwrites o
     JOIN server_categories c ON c.id = o.category_id WHERE o.id = ?`,
    [overwriteId],
  );
  if (!rows.length) throw new Error('Overwrite not found.');
  const bits = await computeServerPermissions(userId, rows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit permissions.');
  await pool.execute('DELETE FROM server_category_overwrites WHERE id = ?', [overwriteId]);
  await resyncCategoryMembers(rows[0].category_id, rows[0].server_id);
  audit(userId, rows[0].server_id, 'category.permission_update', 'category', rows[0].category_id, { overwrite_id: overwriteId, removed: true });
  return null;
}

// --- Threads -----------------------------------------------------------------

// A thread is a kind='thread' conversation hanging off a parent message in a
// server channel. Membership is copied from the parent channel at creation;
// permissions resolve through the same channel bitfield (kind='thread' is
// accepted by computeChannelPermissions).
export async function createThread(userId, messageId) {
  const [msgRows] = await pool.execute(
    `SELECT m.id, m.conversation_id, m.content, m.thread_conversation_id,
            c.server_id, c.kind
     FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.id = ? LIMIT 1`,
    [messageId],
  );
  const msg = msgRows[0];
  if (!msg) throw new Error('Message not found.');
  if (msg.thread_conversation_id) return { thread_id: msg.thread_conversation_id, existing: true };
  if (msg.kind !== 'channel' || !msg.server_id) {
    throw new Error('Threads can only be started in server channels.');
  }

  const [mem] = await pool.execute(
    'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
    [msg.conversation_id, userId],
  );
  if (!mem.length) throw new Error('You are not a member of this channel.');
  const bits = await computeChannelPermissions(userId, msg.conversation_id);
  if (!hasPerm(bits, PERMISSIONS.SEND_MESSAGES) || !hasPerm(bits, PERMISSIONS.READ_MESSAGE_HISTORY)) {
    throw new Error('You cannot start a thread in this channel.');
  }

  const snippet = String(msg.content || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Thread';
  const threadId = newId();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [posRows] = await connection.execute(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM conversations WHERE server_id = ?',
      [msg.server_id],
    );
    await connection.execute(
      `INSERT INTO conversations (id, is_group, name, created_by, server_id, kind, position, topic, thread_parent_message_id)
       VALUES (?, FALSE, ?, ?, ?, 'thread', ?, NULL, ?)`,
      [threadId, snippet, userId, msg.server_id, Number(posRows[0].next_pos), messageId],
    );
    // Copy channel membership (with roles) so the thread inherits access.
    const [members] = await connection.execute(
      'SELECT user_id, role FROM conversation_members WHERE conversation_id = ?',
      [msg.conversation_id],
    );
    for (const m of members) {
      await connection.execute(
        'INSERT IGNORE INTO conversation_members (id, conversation_id, user_id, role) VALUES (?, ?, ?, ?)',
        [newId(), threadId, m.user_id, m.role || 'member'],
      );
    }
    await connection.execute(
      'UPDATE messages SET thread_conversation_id = ? WHERE id = ?',
      [threadId, messageId],
    );
    await connection.commit();
    return { thread_id: threadId, existing: false };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// --- Emoji & audit log ---------------------------------------------------------

const EMOJI_NAME_RE = /^[a-z0-9_]{2,32}$/;

export async function listServerEmojis(userId, serverId) {
  await requireMembership(userId, serverId);
  const [rows] = await readPool().execute(
    'SELECT id, name, url, created_by, created_at FROM server_emojis WHERE server_id = ? ORDER BY name ASC',
    [serverId],
  );
  return rows;
}

export async function createServerEmoji(userId, serverId, name, url) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_GUILD_EXPRESSIONS)) {
    throw new Error('You need Manage Expressions to add emoji.');
  }
  const clean = String(name || '').trim().toLowerCase();
  if (!EMOJI_NAME_RE.test(clean)) {
    throw new Error('Emoji names use lowercase letters, numbers and underscores (2-32 chars).');
  }
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl || cleanUrl.length > 2048) throw new Error('Invalid emoji URL.');
  const id = newId();
  try {
    await pool.execute(
      'INSERT INTO server_emojis (id, server_id, name, url, created_by) VALUES (?, ?, ?, ?, ?)',
      [id, serverId, clean, cleanUrl, userId],
    );
  } catch (error) {
    const msg = String(error?.message || error);
    if (msg.includes('uq_server_emoji_name') || error?.code === '23505') {
      throw new Error(`An emoji named :${clean}: already exists.`);
    }
    throw error;
  }
  audit(userId, serverId, 'emoji.create', 'emoji', id, { name: clean });
  return id;
}

export async function deleteServerEmoji(userId, emojiId) {
  const [rows] = await pool.execute('SELECT server_id, name, created_by FROM server_emojis WHERE id = ?', [emojiId]);
  if (!rows.length) throw new Error('Emoji not found.');
  const { server_id: serverId, name, created_by: createdBy } = rows[0];
  const bits = await computeServerPermissions(userId, serverId);
  const canManage = hasPerm(bits, PERMISSIONS.MANAGE_GUILD_EXPRESSIONS);
  if (!canManage && createdBy !== userId) throw new Error('You cannot delete this emoji.');
  await pool.execute('DELETE FROM server_emojis WHERE id = ?', [emojiId]);
  audit(userId, serverId, 'emoji.delete', 'emoji', emojiId, { name });
  return null;
}

// --- Stickers ----------------------------------------------------------------
// Same permission model as emoji (Manage Expressions to add, creator or
// managers to delete) and the same membership rule for use: a sticker from
// any server you belong to can be sent in any chat. Message-send membership
// + existence is re-validated in server/api/data/validation.mjs.

export async function listServerStickers(userId, serverId) {
  await requireMembership(userId, serverId);
  const [rows] = await readPool().execute(
    'SELECT id, server_id, name, url, created_by, created_at FROM server_stickers WHERE server_id = ? ORDER BY name ASC',
    [serverId],
  );
  return rows;
}

export async function createServerSticker(userId, serverId, name, url) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_GUILD_EXPRESSIONS)) {
    throw new Error('You need Manage Expressions to add stickers.');
  }
  const clean = String(name || '').trim().toLowerCase();
  if (!EMOJI_NAME_RE.test(clean)) {
    throw new Error('Sticker names use lowercase letters, numbers and underscores (2-32 chars).');
  }
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl || cleanUrl.length > 2048) throw new Error('Invalid sticker URL.');
  const id = newId();
  try {
    await pool.execute(
      'INSERT INTO server_stickers (id, server_id, name, url, created_by) VALUES (?, ?, ?, ?, ?)',
      [id, serverId, clean, cleanUrl, userId],
    );
  } catch (error) {
    const msg = String(error?.message || error);
    if (msg.includes('uq_server_sticker_name') || error?.code === '23505') {
      throw new Error(`A sticker named :${clean}: already exists.`);
    }
    throw error;
  }
  audit(userId, serverId, 'sticker.create', 'sticker', id, { name: clean });
  return id;
}

export async function deleteServerSticker(userId, stickerId) {
  const [rows] = await pool.execute('SELECT server_id, name, created_by FROM server_stickers WHERE id = ?', [stickerId]);
  if (!rows.length) throw new Error('Sticker not found.');
  const { server_id: serverId, name, created_by: createdBy } = rows[0];
  const bits = await computeServerPermissions(userId, serverId);
  const canManage = hasPerm(bits, PERMISSIONS.MANAGE_GUILD_EXPRESSIONS);
  if (!canManage && createdBy !== userId) throw new Error('You cannot delete this sticker.');
  await pool.execute('DELETE FROM server_stickers WHERE id = ?', [stickerId]);
  audit(userId, serverId, 'sticker.delete', 'sticker', stickerId, { name });
  return null;
}

// Bulk loader for the client expression store: every custom emoji and
// sticker across all servers the caller belongs to, in two queries.
export async function listMyExpressions(userId) {
  const [emojis] = await readPool().execute(
    `SELECT e.id, e.server_id, e.name, e.url, e.created_by, e.created_at
     FROM server_emojis e JOIN server_members m ON m.server_id = e.server_id
     WHERE m.user_id = ? ORDER BY e.name ASC`,
    [userId],
  );
  const [stickers] = await readPool().execute(
    `SELECT s.id, s.server_id, s.name, s.url, s.created_by, s.created_at
     FROM server_stickers s JOIN server_members m ON m.server_id = s.server_id
     WHERE m.user_id = ? ORDER BY s.name ASC`,
    [userId],
  );
  return { emojis, stickers };
}

export async function listServerAuditLog(userId, serverId, limit = 50) {
  await requireMembership(userId, serverId);
  const isOwner = await isServerOwner(userId, serverId);
  if (!isOwner) {
    const bits = await computeServerPermissions(userId, serverId);
    if (!hasPerm(bits, PERMISSIONS.VIEW_AUDIT_LOG) && !hasPerm(bits, PERMISSIONS.MANAGE_GUILD)) {
      throw new Error('You need View Audit Log to see the audit log.');
    }
  }
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const [rows] = await readPool().execute(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.details, a.created_at,
            p.username AS actor_username, p.display_name AS actor_display_name, p.avatar_url AS actor_avatar_url
     FROM server_audit_log a LEFT JOIN profiles p ON p.id = a.actor_id
     WHERE a.server_id = ? ORDER BY a.created_at DESC LIMIT ?`,
    [serverId, safeLimit],
  );
  return rows.map((r) => ({ ...r, details: r.details ? safeJson(r.details) : null }));
}

function safeJson(value) {
  try { return JSON.parse(value); } catch { return null; }
}
