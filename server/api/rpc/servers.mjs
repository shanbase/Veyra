import { randomUUID } from 'node:crypto';
import { pool, readPool, isPostgres } from '../../core/db.mjs';
import { boolParam } from './shared.mjs';
import { PERMISSIONS, DEFAULT_EVERYONE_PERMISSIONS, OWNER_PERMISSIONS, computeChannelPermissions, computeServerChannelPermissions, hasPerm, isServerOwner, isTimedOut, computeServerPermissions } from './permissions.mjs';
import { getUnreadCounts } from '../../services/redis.mjs';
import { decryptField } from '../../services/encryption.mjs';

const newId = () => randomUUID();
const INVITE_CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function inviteCode() {
  let code = '';
  for (let i = 0; i < 10; i++) code += INVITE_CODE_ALPHABET[Math.floor(Math.random() * INVITE_CODE_ALPHABET.length)];
  return code;
}

async function addChannelMember(channelId, userId, role = 'member', connection = pool) {
  await connection.execute(
    'INSERT IGNORE INTO conversation_members (id, conversation_id, user_id, role) VALUES (?, ?, ?, ?)',
    [newId(), channelId, userId, role],
  );
}

async function canViewChannel(userId, channelId, connection = pool) {
  const bits = await computeChannelPermissions(userId, channelId, connection);
  return hasPerm(bits, PERMISSIONS.VIEW_CHANNEL);
}

async function syncChannelMembers(channelId, serverId, connection = pool) {
  const [members] = await connection.execute('SELECT user_id FROM server_members WHERE server_id = ?', [serverId]);
  for (const m of members) {
    if (await canViewChannel(m.user_id, channelId, connection)) {
      await addChannelMember(channelId, m.user_id, 'member', connection);
    }
  }
}

async function addMemberToAllChannels(serverId, userId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ? AND kind IN ('channel', 'voice')",
    [serverId],
  );
  for (const ch of channels) {
    if (await canViewChannel(userId, ch.id, connection)) {
      await addChannelMember(ch.id, userId, 'member', connection);
    }
  }
  const [threads] = await connection.execute(
    `SELECT c.id AS id, m.conversation_id AS parent_id
     FROM conversations c JOIN messages m ON m.id = c.thread_parent_message_id
     WHERE c.server_id = ? AND c.kind = 'thread' AND c.is_private = FALSE`,
    [serverId],
  );
  for (const thread of threads) {
    if (await canViewChannel(userId, thread.parent_id, connection)) {
      await addChannelMember(thread.id, userId, 'member', connection);
    }
  }
}

async function removeMemberFromAllChannels(serverId, userId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ?",
    [serverId],
  );
  for (const ch of channels) {
    await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [ch.id, userId]);
  }
}

// Realigns one member's conversation_members rows with their current
// VIEW_CHANNEL bits across every channel (and its threads) in a server.
// Call after any change that can alter computed permissions for that member:
// role assignment/removal and ownership transfer. Overwrite edits already
// resync via resyncChannelMembers/resyncCategoryMembers.
async function resyncMemberChannelAccess(serverId, userId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ? AND kind IN ('channel', 'voice')",
    [serverId],
  );
  for (const ch of channels) {
    if (await canViewChannel(userId, ch.id, connection)) {
      await addChannelMember(ch.id, userId, 'member', connection);
    } else {
      await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [ch.id, userId]);
    }
  }
  const [threads] = await connection.execute(
    `SELECT c.id AS id, m.conversation_id AS parent_id
     FROM conversations c JOIN messages m ON m.id = c.thread_parent_message_id
     WHERE c.server_id = ? AND c.kind = 'thread' AND c.is_private = FALSE`,
    [serverId],
  );
  for (const thread of threads) {
    if (await canViewChannel(userId, thread.parent_id, connection)) {
      await addChannelMember(thread.id, userId, 'member', connection);
    } else {
      await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [thread.id, userId]);
    }
  }
}

// Full-server variant for role permission edits and role deletion, where
// every holder of the role may be affected.
async function resyncAllServerChannels(serverId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ? AND kind IN ('channel', 'voice')",
    [serverId],
  );
  for (const ch of channels) await resyncChannelMembers(ch.id, serverId, connection);
}

async function requireMembership(userId, serverId, connection = pool) {
  const [rows] = await connection.execute(
    'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  if (!rows.length) throw new Error('You are not a member of this server.');
}

async function audit(userId, serverId, action, targetType = null, targetId = null, details = null) {
  try {
    await pool.execute(
      'INSERT INTO server_audit_log (id, server_id, actor_id, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [newId(), serverId, userId, action, targetType, targetId, details ? JSON.stringify(details) : null],
    );
  } catch (error) {
    console.error('Audit log write failed:', action, error?.message || error);
  }
}

// Starter layouts for the Create Server template picker. Unknown keys fall
// back to blank; every template's first channel becomes the landing channel.
const SERVER_TEMPLATES = {
  blank: {
    categories: [
      { name: 'Text Channels', channels: [['general', 'General discussion']] },
    ],
  },
  gaming: {
    categories: [
      {
        name: '🎮 Gaming',
        channels: [
          ['general', 'General discussion'],
          ['lfg', 'Looking for group'],
          ['clips', 'Share your best clips'],
        ],
      },
      {
        name: '💬 Community',
        channels: [
          ['introductions', 'Say hello'],
          ['media', 'Screenshots and fan art'],
        ],
      },
    ],
  },
  friends: {
    categories: [
      {
        name: '💬 Hangout',
        channels: [
          ['general', 'General discussion'],
          ['memes', 'Only the finest memes'],
          ['media', 'Photos and videos'],
        ],
      },
      {
        name: '🎉 Plans',
        channels: [['plans', 'Plans and meetups']],
      },
    ],
  },
  study: {
    categories: [
      {
        name: '📚 Study Group',
        channels: [
          ['general', 'General discussion'],
          ['resources', 'Links, notes and materials'],
          ['questions', 'Ask away'],
        ],
      },
      {
        name: '🎯 Focus',
        channels: [['goals', 'Daily goals and check-ins']],
      },
    ],
  },
  school: {
    categories: [
      {
        name: '🏫 School Club',
        channels: [
          ['announcements', 'Club announcements'],
          ['general', 'General discussion'],
          ['homework', 'Homework help'],
        ],
      },
    ],
  },
};

export async function createServer(userId, name, iconUrl = null, templateKey = null) {
  // Servers parked (see SERVERS_ENABLED in src/lib/chat/servers.ts) — keep
  // in sync: flip both to re-enable.
  throw new Error('Servers are temporarily disabled.');
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Server name is required.');
  if (cleanName.length > 100) throw new Error('Server name is too long.');

  const connection = await pool.getConnection();
  const serverId = newId();
  const template = SERVER_TEMPLATES[templateKey] || SERVER_TEMPLATES.blank;
  let channelId = null;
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
    await connection.execute(
      `INSERT INTO server_roles (id, server_id, name, permissions, position, is_everyone)
       VALUES (?, ?, '@everyone', ?, 0, TRUE)`,
      [newId(), serverId, String(DEFAULT_EVERYONE_PERMISSIONS)],
    );
    let categoryPosition = 0;
    for (const category of template.categories) {
      const categoryId = newId();
      await connection.execute(
        'INSERT INTO server_categories (id, server_id, name, position) VALUES (?, ?, ?, ?)',
        [categoryId, serverId, category.name, categoryPosition],
      );
      let channelPosition = 0;
      for (const [channelName, topic] of category.channels) {
        const newChannelId = newId();
        if (!channelId) channelId = newChannelId;
        await connection.execute(
          `INSERT INTO conversations (id, is_group, name, created_by, server_id, category_id, kind, position, topic)
           VALUES (?, FALSE, ?, ?, ?, ?, 'channel', ?, ?)`,
          [newChannelId, channelName, userId, serverId, categoryId, channelPosition, topic || ''],
        );
        await addChannelMember(newChannelId, userId, 'owner', connection);
        channelPosition += 1;
      }
      categoryPosition += 1;
    }
    await connection.commit();
    await audit(userId, serverId, 'server.create', 'server', serverId, { name: cleanName });
    return {
      server_id: serverId,
      channel_id: channelId,
      server: {
        id: serverId,
        name: cleanName,
        icon_url: iconUrl,
        banner_url: null,
        banner_gradient: null,
        description: null,
        traits: null,
        tag_name: null,
        tag_badge: null,
        tag_color: null,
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
    `SELECT s.id, s.name, s.icon_url, s.banner_url, s.banner_gradient, s.description, s.traits,
      s.tag_name, s.tag_badge, s.tag_color, s.is_public, s.is_verified, s.owner_id, s.created_at,
      sm.joined_at, sm.nickname, sm.position,
      COALESCE(mc.member_count, 0) AS member_count,
      uss.last_channel_id
     FROM servers s
     JOIN server_members sm ON sm.server_id = s.id AND sm.user_id = ?
     LEFT JOIN (
       SELECT server_id, COUNT(*) AS member_count FROM server_members GROUP BY server_id
     ) mc ON mc.server_id = s.id
     LEFT JOIN user_server_state uss ON uss.server_id = s.id AND uss.user_id = ?
     ORDER BY sm.position ASC, s.created_at ASC`,
    [userId, userId],
  );
  const serverIds = rows.map((r) => r.id);
  const unreadByServer = new Map();
  const mentionByServer = new Map();
  try {
    const [convRows] = serverIds.length ? await readPool().execute(
      `SELECT id, server_id FROM conversations WHERE server_id IN (${serverIds.map(() => '?').join(',')}) AND kind IN ('channel', 'thread')`,
      serverIds,
    ) : [[]];
    const unread = await getUnreadCounts(userId, convRows.map((c) => c.id)).catch(() => ({}));
    const bitsByChannel = new Map();
    for (const sid of serverIds) {
      const ids = convRows.filter((c) => c.server_id === sid).map((c) => c.id);
      if (!ids.length) continue;
      try {
        const m = await computeServerChannelPermissions(userId, sid, ids, readPool());
        for (const [k, v] of m) bitsByChannel.set(k, v);
      } catch { void 0; }
    }
    const withUnread = convRows.filter((c) => Number(unread[String(c.id)] || 0) > 0);
    const counts = await countChannelMentions(userId, withUnread.map((c) => c.id), bitsByChannel).catch(() => new Map());
    for (const c of convRows) {
      unreadByServer.set(c.server_id, (unreadByServer.get(c.server_id) || 0) + Number(unread[String(c.id)] || 0));
      mentionByServer.set(c.server_id, (mentionByServer.get(c.server_id) || 0) + Number(counts.get(c.id) || 0));
    }
  } catch { void 0; }
  return rows.map((r) => ({
    ...r,
    is_public: Boolean(r.is_public),
    is_verified: Boolean(r.is_verified),
    unread_count: Number(unreadByServer.get(r.id) || 0),
    mention_count: Number(mentionByServer.get(r.id) || 0),
  }));
}

export async function reorderMyServers(userId, serverIds) {
  const ids = (Array.isArray(serverIds) ? serverIds : []).map(String).filter(Boolean).slice(0, 500);
  for (let i = 0; i < ids.length; i++) {
    await pool.execute(
      'UPDATE server_members SET position = ? WHERE server_id = ? AND user_id = ?',
      [i + 1, ids[i], userId],
    );
  }
  return null;
}

export async function setLastChannel(userId, serverId, channelId) {
  await requireMembership(userId, serverId);
  if (channelId) {
    const [conv] = await pool.execute(
      "SELECT 1 FROM conversations WHERE id = ? AND server_id = ? AND kind = 'channel' LIMIT 1",
      [channelId, serverId],
    );
    if (!conv.length) throw new Error('Channel not found in this server.');
  }
  await pool.execute(
    `INSERT INTO user_server_state (user_id, server_id, last_channel_id) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE last_channel_id = VALUES(last_channel_id), updated_at = CURRENT_TIMESTAMP(3)`,
    [userId, serverId, channelId || null],
  );
  return null;
}

// Public discovery listing: servers flagged is_public, excluding any the
// caller is banned from. Ordered by member count so larger communities
// surface first.
export async function listPublicServers(userId) {
  const [rows] = await readPool().execute(
    `SELECT s.id, s.name, s.icon_url, s.banner_url, s.banner_gradient, s.description, s.traits, s.is_public, s.is_verified, s.created_at,
            (SELECT COUNT(*) FROM server_members sm WHERE sm.server_id = s.id) AS member_count,
            EXISTS(SELECT 1 FROM server_members mine WHERE mine.server_id = s.id AND mine.user_id = ?) AS is_member
     FROM servers s
     WHERE s.is_public = ?
       AND NOT EXISTS (SELECT 1 FROM server_bans b WHERE b.server_id = s.id AND b.user_id = ?)
     ORDER BY member_count DESC, s.created_at DESC
     LIMIT 100`,
    [userId, boolParam(true), userId],
  );
  return rows.map((row) => ({ ...row, is_verified: Boolean(row.is_verified), member_count: Number(row.member_count || 0), is_member: Boolean(row.is_member) }));
}

// Joining a public server without an invite code. Channel memberships go
// through the same VIEW_CHANNEL filter as invite joins.
export async function joinPublicServer(userId, serverId) {
  const [rows] = await pool.execute('SELECT id, is_public FROM servers WHERE id = ?', [serverId]);
  if (!rows.length || !rows[0].is_public) throw new Error('Server not found.');
  const [bannedRows] = await pool.execute('SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ? LIMIT 1', [serverId, userId]);
  if (bannedRows.length) throw new Error('You are banned from this server.');
  await assertJoinVerification(userId, serverId);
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
    await addMemberToAllChannels(serverId, userId, connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await audit(userId, serverId, 'member.join', 'member', userId);
  return { server_id: serverId, already_member: false };
}

export async function getServer(userId, serverId) {
  const [servers, members, roles, myRoles, memberRoles, isOwner] = await Promise.all([
    readPool().execute('SELECT * FROM servers WHERE id = ?', [serverId]).then(([r]) => r),
    readPool().execute(
      `SELECT sm.user_id, sm.nickname, sm.joined_at, sm.timeout_until, p.username, p.display_name, p.avatar_url, p.tag_server_id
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
  if (fields.banner_gradient !== undefined) {
    const value = fields.banner_gradient ? String(fields.banner_gradient) : null;
    if (value && !/^#[0-9a-fA-F]{6}$/.test(value)) throw new Error('Invalid banner color.');
    sets.push('banner_gradient = ?'); args.push(value);
  }
  if (fields.description !== undefined) {
    const value = fields.description ? String(fields.description).slice(0, 50) : null;
    sets.push('description = ?'); args.push(value);
  }
  if (fields.traits !== undefined) {
    let value = null;
    if (Array.isArray(fields.traits)) {
      const clean = fields.traits.map((t) => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 5);
      value = clean.length ? JSON.stringify(clean) : null;
    }
    sets.push('traits = ?'); args.push(value);
  }
  if (fields.tag_name !== undefined) {
    const raw = fields.tag_name ? String(fields.tag_name).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) : '';
    sets.push('tag_name = ?'); args.push(raw || null);
  }
  if (fields.tag_badge !== undefined) {
    sets.push('tag_badge = ?'); args.push(fields.tag_badge ? String(fields.tag_badge).slice(0, 16) : null);
  }
  if (fields.tag_color !== undefined) {
    const value = fields.tag_color ? String(fields.tag_color) : null;
    if (value && !/^#[0-9a-fA-F]{6}$/.test(value)) throw new Error('Invalid tag color.');
    sets.push('tag_color = ?'); args.push(value);
  }
  if (fields.is_public !== undefined) {
    sets.push('is_public = ?'); args.push(boolParam(fields.is_public === true || fields.is_public === 'true' || fields.is_public === 1 || fields.is_public === '1'));
  }
  if (fields.verification_level !== undefined) {
    const level = Number(fields.verification_level);
    if (!Number.isInteger(level) || level < 0 || level > 3) throw new Error('Invalid verification level.');
    sets.push('verification_level = ?'); args.push(level);
  }
  if (fields.default_message_notifications !== undefined) {
    const mode = Number(fields.default_message_notifications);
    if (!Number.isInteger(mode) || mode < 0 || mode > 1) throw new Error('Invalid default notification setting.');
    sets.push('default_message_notifications = ?'); args.push(mode);
  }
  if (fields.explicit_content_filter !== undefined) {
    const filter = Number(fields.explicit_content_filter);
    if (!Number.isInteger(filter) || filter < 0 || filter > 2) throw new Error('Invalid content filter setting.');
    sets.push('explicit_content_filter = ?'); args.push(filter);
  }
  if (fields.age_restricted !== undefined) {
    sets.push('age_restricted = ?'); args.push(boolParam(!!fields.age_restricted));
  }
  for (const channelField of ['system_channel_id', 'rules_channel_id']) {
    if (fields[channelField] !== undefined) {
      const channelId = fields[channelField] || null;
      if (channelId) {
        const [conv] = await pool.execute("SELECT 1 FROM conversations WHERE id = ? AND server_id = ? AND kind = 'channel' LIMIT 1", [channelId, serverId]);
        if (!conv.length) throw new Error('Channel not found in this server.');
      }
      sets.push(`${channelField} = ?`); args.push(channelId);
    }
  }
  if (!sets.length) return null;
  sets.push('updated_at = CURRENT_TIMESTAMP(3)');
  args.push(serverId);
  await pool.execute(`UPDATE servers SET ${sets.join(', ')} WHERE id = ?`, args);
  await audit(userId, serverId, 'server.update', 'server', serverId, { fields: Object.keys(fields) });
  return null;
}

export async function deleteServer(userId, serverId) {
  const isOwner = await isServerOwner(userId, serverId);
  if (!isOwner) throw new Error('Only the server owner can delete the server.');
  await pool.execute("DELETE FROM conversations WHERE server_id = ?", [serverId]);
  await pool.execute('DELETE FROM servers WHERE id = ?', [serverId]);
  return null;
}

function escapeRegExpText(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Counts unread messages mentioning this user per channel. Message content
// is encrypted at rest, so this decrypts a capped sample of unread rows
// (latest 200 per channel, 2000 total) in-process. Counts are therefore
// exact for typical inboxes and a floor for very large unread backlogs.
async function countChannelMentions(userId, channelIds, bitsByChannel) {
  const counts = new Map(channelIds.map((id) => [id, 0]));
  if (!channelIds.length) return counts;
  const [profileRows, roleRows] = await Promise.all([
    readPool().execute('SELECT username FROM profiles WHERE id = ? LIMIT 1', [userId]).then(([r]) => r),
    readPool().execute('SELECT role_id FROM server_member_roles WHERE user_id = ?', [userId]).then(([r]) => r),
  ]);
  const username = profileRows[0]?.username || '';
  const myRoleIds = new Set(roleRows.map((r) => r.role_id));
  const usernameRe = username ? new RegExp(`(^|[^A-Za-z0-9_])@${escapeRegExpText(username)}(?=$|[^A-Za-z0-9_])`, 'i') : null;
  let scanned = 0;
  for (const channelId of channelIds) {
    if (scanned >= 2000) break;
    const [rows] = await readPool().execute(
      'SELECT content FROM messages WHERE conversation_id = ? AND sender_id <> ? AND read_at IS NULL ORDER BY created_at DESC LIMIT 200',
      [channelId, userId],
    );
    scanned += rows.length;
    const canEveryone = hasPerm(bitsByChannel?.get(channelId) ?? 0n, PERMISSIONS.MENTION_EVERYONE);
    let count = 0;
    for (const row of rows) {
      const text = String(decryptField(row.content) || '');
      let hit = usernameRe ? usernameRe.test(text) : false;
      if (!hit && canEveryone && /(^|\s)@(everyone|here)(?=$|[^A-Za-z0-9_])/i.test(text)) hit = true;
      if (!hit && myRoleIds.size > 0) {
        for (const m of text.matchAll(/<@&([0-9a-fA-F-]{36})>/g)) {
          if (myRoleIds.has(m[1])) { hit = true; break; }
        }
      }
      if (hit) count += 1;
    }
    counts.set(channelId, count);
  }
  return counts;
}

export async function listServerChannels(userId, serverId) {
  await requireMembership(userId, serverId);
  const [categoriesRaw, channelsRaw] = await Promise.all([
    readPool().execute(
      'SELECT * FROM server_categories WHERE server_id = ? ORDER BY position ASC, created_at ASC',
      [serverId],
    ).then(([rows]) => rows),
    readPool().execute(
      `SELECT c.id, c.name, c.topic, c.category_id, c.position, c.kind, c.thread_parent_message_id, c.server_id, c.is_announcement, c.rate_limit_per_user, c.user_limit,
         COALESCE((SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id = c.id), c.created_at) AS last_message_at
       FROM conversations c
       WHERE c.server_id = ? AND c.kind IN ('channel', 'voice')
       ORDER BY c.position ASC, c.created_at ASC`,
      [serverId],
    ).then(([rows]) => rows),
  ]);
  const categories = categoriesRaw;
  const channels = channelsRaw;
  const [unread, permMap, threadsRaw] = await Promise.all([
    getUnreadCounts(userId, channels.map((ch) => ch.id)).catch(() => ({})),
    computeServerChannelPermissions(
      userId, serverId, channels.map((ch) => ch.id), readPool(),
    ).catch(() => null),
    readPool().execute(
      `SELECT c.id, c.name, c.is_private, m.conversation_id AS parent_channel_id,
              COALESCE((SELECT MAX(m2.created_at) FROM messages m2 WHERE m2.conversation_id = c.id), c.created_at) AS last_message_at
       FROM conversations c
       JOIN messages m ON m.id = c.thread_parent_message_id
       JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = ?
       WHERE c.server_id = ? AND c.kind = 'thread'
       ORDER BY last_message_at DESC
       LIMIT 50`,
      [userId, serverId],
    ).then(([r]) => r).catch(() => []),
  ]);
  const everyoneBitsByChannel = new Map();
  try {
    const [everyoneRows] = await readPool().execute(
      'SELECT id, permissions FROM server_roles WHERE server_id = ? AND is_everyone = TRUE LIMIT 1',
      [serverId],
    );
    const everyoneId = everyoneRows[0]?.id;
    if (everyoneId) {
      const baseBits = BigInt(everyoneRows[0].permissions || 0);
      const allChannelIds = channels.map((ch) => ch.id);
      const allCategoryIds = [...new Set(channels.map((ch) => ch.category_id).filter(Boolean))];
      const [channelOws] = allChannelIds.length ? await readPool().execute(
        `SELECT conversation_id, allow, deny FROM channel_overwrites WHERE role_id = ? AND conversation_id IN (${allChannelIds.map(() => '?').join(',')})`,
        [everyoneId, ...allChannelIds],
      ) : [[]];
      const [categoryOws] = allCategoryIds.length ? await readPool().execute(
        `SELECT category_id, allow, deny FROM server_category_overwrites WHERE role_id = ? AND category_id IN (${allCategoryIds.map(() => '?').join(',')})`,
        [everyoneId, ...allCategoryIds],
      ) : [[]];
      const catAgg = new Map();
      for (const ow of categoryOws) {
        const cur = catAgg.get(ow.category_id) || { allow: 0n, deny: 0n };
        cur.allow |= BigInt(ow.allow || 0);
        cur.deny |= BigInt(ow.deny || 0);
        catAgg.set(ow.category_id, cur);
      }
      const chAgg = new Map();
      for (const ow of channelOws) {
        const cur = chAgg.get(ow.conversation_id) || { allow: 0n, deny: 0n };
        cur.allow |= BigInt(ow.allow || 0);
        cur.deny |= BigInt(ow.deny || 0);
        chAgg.set(ow.conversation_id, cur);
      }
      for (const ch of channels) {
        let bits = baseBits;
        const catLayer = ch.category_id ? catAgg.get(ch.category_id) : null;
        if (catLayer) bits = (bits & ~catLayer.deny) | catLayer.allow;
        const chLayer = chAgg.get(ch.id);
        if (chLayer) bits = (bits & ~chLayer.deny) | chLayer.allow;
        everyoneBitsByChannel.set(ch.id, bits);
      }
    }
  } catch { void 0; }
  const threadUnread = threadsRaw.length
    ? await getUnreadCounts(userId, threadsRaw.map((t) => t.id)).catch(() => ({}))
    : {};
  const mentionBits = new Map(permMap || everyoneBitsByChannel);
  for (const t of threadsRaw) mentionBits.set(t.id, permMap?.get(t.parent_channel_id) ?? 0n);
  const mentionCounts = await countChannelMentions(
    userId,
    [
      ...channels.filter((ch) => Number(unread[String(ch.id)] || 0) > 0).map((ch) => ch.id),
      ...threadsRaw.filter((t) => Number(threadUnread[String(t.id)] || 0) > 0).map((t) => t.id),
    ],
    mentionBits,
  ).catch(() => new Map());
  const threads = threadsRaw.map((t) => ({
    ...t,
    is_private: Boolean(t.is_private),
    unread_count: Number(threadUnread[String(t.id)] || 0),
    mention_count: Number(mentionCounts.get(t.id) || 0),
    permissions: String(permMap?.get(t.parent_channel_id) ?? 0n),
  }));
  const withPerms = channels
    .filter((ch) => !permMap || hasPerm(permMap.get(ch.id) ?? 0n, PERMISSIONS.VIEW_CHANNEL))
    .map((ch) => ({
      ...ch,
      unread_count: Number(unread[String(ch.id)] || 0),
      permissions: String(permMap?.get(ch.id) ?? 0n),
      is_private: everyoneBitsByChannel.has(ch.id) ? !hasPerm(everyoneBitsByChannel.get(ch.id), PERMISSIONS.VIEW_CHANNEL) : false,
      mention_count: Number(mentionCounts.get(ch.id) || 0),
    }));
  const voiceIds = withPerms.filter((ch) => ch.kind === 'voice').map((ch) => ch.id);
  if (voiceIds.length) {
    try {
      const [occRows] = await readPool().execute(
        `SELECT channel_id, user_id FROM voice_channel_occupancy WHERE channel_id IN (${voiceIds.map(() => '?').join(',')})`,
        voiceIds,
      );
      const byChannel = new Map();
      for (const row of occRows) {
        const list = byChannel.get(row.channel_id) || [];
        list.push(row.user_id);
        byChannel.set(row.channel_id, list);
      }
      for (const ch of withPerms) {
        if (ch.kind === 'voice') ch.voice_occupants = byChannel.get(ch.id) || [];
      }
    } catch { void 0; }
  }
  return { categories, channels: withPerms, threads };
}

export async function createChannel(userId, serverId, name, options = {}) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to create channels.');
  const cleanName = String(name || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-_]/g, '');
  if (!cleanName) throw new Error('Channel name is required.');
  if (cleanName.length > 100) throw new Error('Channel name is too long.');
  if (options.category_id) {
    const [cat] = await pool.execute('SELECT 1 FROM server_categories WHERE id = ? AND server_id = ?', [options.category_id, serverId]);
    if (!cat.length) throw new Error('Category not found in this server.');
  }
  const rawRate = Number(options.rate_limit_per_user || 0);
  const rateLimit = Number.isFinite(rawRate) ? Math.max(0, Math.min(21600, Math.floor(rawRate))) : 0;
  const channelKind = options.kind === 'voice' ? 'voice' : 'channel';
  const isAnnouncement = channelKind !== 'voice' && !!options.is_announcement;
  const rawUserLimit = Number(options.user_limit || 0);
  const userLimit = channelKind === 'voice' && Number.isFinite(rawUserLimit)
    ? Math.max(0, Math.min(99, Math.floor(rawUserLimit)))
    : 0;

  const connection = await pool.getConnection();
  const id = newId();
  try {
    await connection.beginTransaction();
    const [posRows] = await connection.execute(
      'SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM conversations WHERE server_id = ? AND kind IN (\'channel\', \'voice\')',
      [serverId],
    );
    await connection.execute(
      `INSERT INTO conversations (id, is_group, name, created_by, server_id, category_id, kind, position, topic, rate_limit_per_user, is_announcement, user_limit)
       VALUES (?, FALSE, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, cleanName, userId, serverId, options.category_id || null, channelKind, Number(posRows[0].next_pos), channelKind === 'voice' ? null : (options.topic ? String(options.topic).slice(0, 1024) : null), channelKind === 'voice' ? 0 : rateLimit, boolParam(isAnnouncement), userLimit],
    );
    const overwriteRows = [];
    if (options.private || isAnnouncement) {
      const [everyone] = await connection.execute('SELECT id FROM server_roles WHERE server_id = ? AND is_everyone = TRUE LIMIT 1', [serverId]);
      if (everyone.length) {
        let autoDeny = 0n;
        if (options.private) autoDeny |= PERMISSIONS.VIEW_CHANNEL;
        if (isAnnouncement) autoDeny |= PERMISSIONS.SEND_MESSAGES;
        overwriteRows.push({ role_id: everyone[0].id, allow: 0n, deny: autoDeny });
      }
    }
    const requestedOverwrites = Array.isArray(options.overwrites) ? options.overwrites.slice(0, 100) : [];
    for (const ow of requestedOverwrites) {
      const allow = BigInt(ow?.allow || 0);
      const deny = BigInt(ow?.deny || 0);
      if (allow & deny) continue;
      if (ow.role_id) {
        const [role] = await connection.execute('SELECT 1 FROM server_roles WHERE id = ? AND server_id = ?', [ow.role_id, serverId]);
        if (!role.length) continue;
        overwriteRows.push({ role_id: ow.role_id, allow, deny });
      } else if (ow.member_id) {
        const [mem] = await connection.execute('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?', [serverId, ow.member_id]);
        if (!mem.length) continue;
        overwriteRows.push({ member_id: ow.member_id, allow, deny });
      }
    }
    for (const ow of overwriteRows) {
      await connection.execute(
        'INSERT INTO channel_overwrites (id, conversation_id, role_id, member_id, allow, deny) VALUES (?, ?, ?, ?, ?, ?)',
        [newId(), id, ow.role_id || null, ow.member_id || null, String(ow.allow), String(ow.deny)],
      );
    }
    await syncChannelMembers(id, serverId, connection);
    await connection.commit();
    await audit(userId, serverId, 'channel.create', 'channel', id, { name: cleanName });
    return id;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function updateChannel(userId, channelId, fields) {
  const [convRows] = await pool.execute('SELECT server_id, name, kind FROM conversations WHERE id = ? AND kind IN (\'channel\', \'voice\')', [channelId]);
  const serverId = convRows[0]?.server_id;
  if (!serverId) throw new Error('Channel not found.');
  const channelName = convRows[0].name;
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to edit channels.');

  // Channel-type conversion: text <-> voice. Voice channels have no topic,
  // slowmode, or announcement posting; text channels ignore user_limit.
  let nextKind = convRows[0].kind;
  if (fields.kind !== undefined) {
    if (fields.kind !== 'voice' && fields.kind !== 'channel') throw new Error('Invalid channel type.');
    nextKind = fields.kind;
  }
  let nextUserLimit = null;
  if (fields.user_limit !== undefined) {
    const rawLimit = Number(fields.user_limit);
    if (!Number.isFinite(rawLimit) || rawLimit < 0 || rawLimit > 99) throw new Error('Invalid user limit.');
    nextUserLimit = Math.floor(rawLimit);
  }
  if (nextUserLimit !== null && nextKind !== 'voice') nextUserLimit = 0;

  const sets = [];
  const args = [];
  if (fields.name !== undefined) {
    const name = String(fields.name || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9\-_]/g, '');
    if (!name || name.length > 100) throw new Error('Invalid channel name.');
    sets.push('name = ?'); args.push(name);
  }
  if (fields.topic !== undefined && nextKind !== 'voice') { sets.push('topic = ?'); args.push(fields.topic ? String(fields.topic).slice(0, 1024) : null); }
  if (fields.category_id !== undefined) {
    if (fields.category_id) {
      const [cat] = await pool.execute('SELECT 1 FROM server_categories WHERE id = ? AND server_id = ?', [fields.category_id, serverId]);
      if (!cat.length) throw new Error('Category not found in this server.');
    }
    sets.push('category_id = ?'); args.push(fields.category_id || null);
  }
  if (fields.position !== undefined) { sets.push('position = ?'); args.push(Number(fields.position) || 0); }
  if (fields.rate_limit_per_user !== undefined && nextKind !== 'voice') {
    const rate = Number(fields.rate_limit_per_user);
    if (!Number.isFinite(rate) || rate < 0 || rate > 21600) throw new Error('Invalid slowmode duration.');
    sets.push('rate_limit_per_user = ?'); args.push(Math.floor(rate));
  }
  if (fields.is_announcement !== undefined && nextKind !== 'voice') { sets.push('is_announcement = ?'); args.push(boolParam(!!fields.is_announcement)); }
  if (nextKind === 'voice') {
    sets.push('kind = ?'); args.push('voice');
    sets.push('topic = ?'); args.push(null);
    sets.push('rate_limit_per_user = ?'); args.push(0);
    sets.push('is_announcement = ?'); args.push(boolParam(false));
    if (nextUserLimit !== null) { sets.push('user_limit = ?'); args.push(nextUserLimit); }
  } else if (fields.kind !== undefined) {
    sets.push('kind = ?'); args.push('channel');
    sets.push('user_limit = ?'); args.push(0);
  } else if (nextUserLimit !== null) {
    sets.push('user_limit = ?'); args.push(nextUserLimit);
  }
  if (!sets.length) return null;
  sets.push('updated_at = CURRENT_TIMESTAMP(3)');
  args.push(channelId);
  await pool.execute(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`, args);
  if (fields.category_id !== undefined) await resyncChannelMembers(channelId, serverId);
  if (fields.is_announcement !== undefined && nextKind !== 'voice') {
    const [everyone] = await pool.execute('SELECT id FROM server_roles WHERE server_id = ? AND is_everyone = TRUE LIMIT 1', [serverId]);
    if (everyone.length) {
      const everyoneRoleId = everyone[0].id;
      const [existing] = await pool.execute(
        'SELECT id, allow, deny FROM channel_overwrites WHERE conversation_id = ? AND role_id = ? LIMIT 1',
        [channelId, everyoneRoleId],
      );
      if (fields.is_announcement) {
        if (existing.length) {
          const nextDeny = BigInt(existing[0].deny || 0) | PERMISSIONS.SEND_MESSAGES;
          const nextAllow = BigInt(existing[0].allow || 0) & ~nextDeny;
          await pool.execute('UPDATE channel_overwrites SET allow = ?, deny = ? WHERE id = ?', [String(nextAllow), String(nextDeny), existing[0].id]);
        } else {
          await pool.execute(
            'INSERT INTO channel_overwrites (id, conversation_id, role_id, allow, deny) VALUES (?, ?, ?, ?, ?)',
            [newId(), channelId, everyoneRoleId, '0', String(PERMISSIONS.SEND_MESSAGES)],
          );
        }
      } else if (existing.length) {
        const nextDeny = BigInt(existing[0].deny || 0) & ~PERMISSIONS.SEND_MESSAGES;
        const nextAllow = BigInt(existing[0].allow || 0);
        if (nextAllow === 0n && nextDeny === 0n) {
          await pool.execute('DELETE FROM channel_overwrites WHERE id = ?', [existing[0].id]);
        } else {
          await pool.execute('UPDATE channel_overwrites SET allow = ?, deny = ? WHERE id = ?', [String(nextAllow), String(nextDeny), existing[0].id]);
        }
      }
    }
  }
  await audit(userId, serverId, 'channel.update', 'channel', channelId, { name: channelName, fields: Object.keys(fields) });
  return null;
}

export async function deleteChannel(userId, channelId) {
  const [convRows] = await pool.execute('SELECT server_id, name FROM conversations WHERE id = ? AND kind IN (\'channel\', \'voice\')', [channelId]);
  const serverId = convRows[0]?.server_id;
  if (!serverId) throw new Error('Channel not found.');
  const channelName = convRows[0].name;
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to delete channels.');
  const [countRows] = await pool.execute(
    "SELECT COUNT(*) AS n FROM conversations WHERE server_id = ? AND kind IN ('channel', 'voice')",
    [serverId],
  );
  if (Number(countRows[0].n) <= 1) throw new Error('A server needs at least one channel.');
  await pool.execute('DELETE FROM conversations WHERE id = ?', [channelId]);
  await audit(userId, serverId, 'channel.delete', 'channel', channelId, { name: channelName });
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
  await audit(userId, serverId, 'category.create', 'category', id, { name: cleanName });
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
  await audit(userId, catRows[0].server_id, 'category.update', 'category', categoryId, { name: catRows[0].name, fields: Object.keys(fields) });
  return null;
}

export async function deleteCategory(userId, categoryId) {
  const [catRows] = await pool.execute('SELECT server_id, name FROM server_categories WHERE id = ?', [categoryId]);
  if (!catRows.length) throw new Error('Category not found.');
  const bits = await computeServerPermissions(userId, catRows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to delete categories.');
  const [affectedChannels] = await pool.execute("SELECT id FROM conversations WHERE category_id = ? AND kind IN ('channel', 'voice')", [categoryId]);
  await pool.execute('UPDATE conversations SET category_id = NULL WHERE category_id = ?', [categoryId]);
  await pool.execute('DELETE FROM server_categories WHERE id = ?', [categoryId]);
  for (const ch of affectedChannels) await resyncChannelMembers(ch.id, catRows[0].server_id);
  await audit(userId, catRows[0].server_id, 'category.delete', 'category', categoryId, { name: catRows[0].name });
  return null;
}

export async function reorderServerLayout(userId, serverId, layout) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_CHANNELS)) throw new Error('You need Manage Channels to reorder channels.');

  const groups = Array.isArray(layout?.categories) ? layout.categories : [];
  const uncategorizedIds = Array.isArray(layout?.uncategorized) ? layout.uncategorized.map(String) : [];

  const categoryIds = [];
  const channelAssignments = [];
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
    for (let i = 0; i < categoryIds.length; i++) {
      await connection.execute(
        'UPDATE server_categories SET position = ? WHERE id = ? AND server_id = ?',
        [i, categoryIds[i], serverId],
      );
    }
    for (const a of channelAssignments) {
      await connection.execute(
        'UPDATE conversations SET category_id = ?, position = ? WHERE id = ? AND server_id = ?',
        [a.categoryId, a.position, a.id, serverId],
      );
    }
    await connection.commit();
    await resyncAllServerChannels(serverId, connection);
    await audit(userId, serverId, 'channel.reorder', 'server', serverId, {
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
  const rawMaxUses = options.max_uses != null ? Number(options.max_uses) : NaN;
  const maxUses = Number.isFinite(rawMaxUses) && rawMaxUses > 0 ? Math.max(1, Math.min(1000, rawMaxUses)) : null;
  const rawExpiryHours = options.expires_in_hours != null ? Number(options.expires_in_hours) : NaN;
  const expiresAt = Number.isFinite(rawExpiryHours) && rawExpiryHours > 0
    ? new Date(Date.now() + Math.max(1, Math.min(8760, rawExpiryHours)) * 3600_000)
    : null;
  await pool.execute(
    `INSERT INTO server_invites (id, server_id, channel_id, code, max_uses, expires_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, serverId, channelId, code, maxUses, expiresAt, userId],
  );
  await audit(userId, serverId, 'invite.create', 'invite', id, { code });
  return { id, code, channel_id: channelId, max_uses: maxUses, expires_at: expiresAt };
}

export async function listInvites(userId, serverId) {
  await requireMembership(userId, serverId);
  const isOwner = await isServerOwner(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  const canManageGuild = hasPerm(bits, PERMISSIONS.MANAGE_GUILD);
  if (!isOwner && !canManageGuild && !hasPerm(bits, PERMISSIONS.CREATE_INSTANT_INVITE)) {
    throw new Error('You need Create Invite to list invites.');
  }
  const [rows] = await readPool().execute(
    `SELECT i.id, i.code, i.channel_id, i.uses, i.max_uses, i.expires_at, i.created_at, i.created_by, c.name AS channel_name
     FROM server_invites i LEFT JOIN conversations c ON c.id = i.channel_id
     WHERE i.server_id = ? ORDER BY i.created_at DESC`,
    [serverId],
  );
  if (isOwner || canManageGuild) return rows;
  return rows.filter((row) => row.created_by === userId);
}

export async function revokeInvite(userId, inviteId) {
  const [rows] = await pool.execute('SELECT server_id, created_by FROM server_invites WHERE id = ?', [inviteId]);
  if (!rows.length) throw new Error('Invite not found.');
  const { server_id: serverId, created_by: createdBy } = rows[0];
  const isOwner = await isServerOwner(userId, serverId);
  if (!isOwner && createdBy !== userId) {
    const bits = await computeServerPermissions(userId, serverId);
    if (!hasPerm(bits, PERMISSIONS.MANAGE_GUILD)) throw new Error('You cannot revoke this invite.');
  }
  await pool.execute('DELETE FROM server_invites WHERE id = ?', [inviteId]);
  await audit(userId, serverId, 'invite.delete', 'invite', inviteId);
  return null;
}

async function assertJoinVerification(userId, serverId) {
  const [rows] = await pool.execute('SELECT verification_level FROM servers WHERE id = ? LIMIT 1', [serverId]);
  const level = Number(rows[0]?.verification_level || 0);
  if (level <= 1) return;
  const [profiles] = await pool.execute('SELECT created_at FROM profiles WHERE id = ? LIMIT 1', [userId]);
  const raw = profiles[0]?.created_at;
  if (!raw) return;
  const createdMs = raw instanceof Date ? raw.getTime() : new Date(`${String(raw).replace(' ', 'T')}Z`).getTime();
  if (!Number.isFinite(createdMs)) return;
  const ageMinutes = (Date.now() - createdMs) / 60000;
  if (level === 2 && ageMinutes < 5) throw new Error('This server requires an account at least 5 minutes old.');
  if (level >= 3 && ageMinutes < 10) throw new Error('This server requires an account at least 10 minutes old.');
}

export async function joinServerByCode(userId, code, channelId = null) {
  // Servers parked (see SERVERS_ENABLED in src/lib/chat/servers.ts).
  throw new Error('Servers are temporarily disabled.');
  const clean = String(code || '').trim();
  if (!clean) throw new Error('Invite code is required.');
  const [invites] = await pool.execute('SELECT * FROM server_invites WHERE code = ?', [clean]);
  const invite = invites[0];
  if (!invite) throw new Error('Invite not found or expired.');
  if (invite.max_uses != null && invite.uses >= invite.max_uses) throw new Error('This invite has reached its use limit.');
  if (invite.expires_at && new Date(invite.expires_at) < new Date()) throw new Error('This invite has expired.');

  const serverId = invite.server_id;
  const [bannedRows] = await pool.execute('SELECT 1 FROM server_bans WHERE server_id = ? AND user_id = ? LIMIT 1', [serverId, userId]);
  if (bannedRows.length) throw new Error('You are banned from this server.');
  await assertJoinVerification(userId, serverId);
  const [existing] = await pool.execute(
    'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  if (existing.length) return { server_id: serverId, already_member: true };

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [claim] = await connection.execute(
      'UPDATE server_invites SET uses = uses + 1 WHERE id = ? AND (max_uses IS NULL OR uses < max_uses)',
      [invite.id],
    );
    if (!claim.affectedRows) throw new Error('This invite has reached its use limit.');
    await connection.execute(
      'INSERT INTO server_members (id, server_id, user_id) VALUES (?, ?, ?)',
      [newId(), serverId, userId],
    );
    await addMemberToAllChannels(serverId, userId, connection);
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const targetChannel = channelId || invite.channel_id;
  await audit(userId, serverId, 'member.join', 'member', userId);
  return { server_id: serverId, channel_id: targetChannel, already_member: false };
}

export async function leaveServer(userId, serverId) {
  const isOwner = await isServerOwner(userId, serverId);
  if (isOwner) throw new Error('Transfer ownership or delete the server before leaving.');
  await requireMembership(userId, serverId);
  await removeMemberFromAllChannels(serverId, userId);
  await pool.execute('DELETE FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, userId]);
  await pool.execute('DELETE FROM server_members WHERE server_id = ? AND user_id = ?', [serverId, userId]);
  await audit(userId, serverId, 'member.leave', 'member', userId);
  return null;
}

export async function createRole(userId, serverId, name, options = {}) {
  await requireMembership(userId, serverId);
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to create roles.');
  const requestedBits = parsePermissionBits(options.permissions);
  const actorIsOwner = await isServerOwner(userId, serverId);
  if (!actorIsOwner) assertPermissionSubset(bits, requestedBits);
  const cleanName = String(name || '').trim();
  if (!cleanName || cleanName.length > 100) throw new Error('Invalid role name.');
  const [posRows] = await pool.execute(
    'SELECT COALESCE(MAX(position), 0) + 1 AS next_pos FROM server_roles WHERE server_id = ? AND is_everyone = FALSE',
    [serverId],
  );
  let position = Number(posRows[0].next_pos);
  if (!actorIsOwner) {
    const actorPos = await highestRolePosition(userId, serverId);
    if (Number.isFinite(actorPos)) position = Math.max(1, actorPos - 1);
  }
  const iconUrl = typeof options.icon_url === 'string' && options.icon_url.length <= 2048 ? options.icon_url : null;
  const id = newId();
  await pool.execute(
    `INSERT INTO server_roles (id, server_id, name, color, icon_url, permissions, position, hoist, mentionable)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, serverId, cleanName, options.color || null, iconUrl, String(requestedBits), position,
     boolParam(!!options.hoist), boolParam(!!options.mentionable)],
  );
  await audit(userId, serverId, 'role.create', 'role', id, { name: cleanName });
  return id;
}

export async function updateRole(userId, roleId, fields) {
  const [roleRows] = await pool.execute('SELECT server_id, name, is_everyone, position, color, permissions, hoist, mentionable FROM server_roles WHERE id = ?', [roleId]);
  if (!roleRows.length) throw new Error('Role not found.');
  const bits = await computeServerPermissions(userId, roleRows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit roles.');
  const actorIsOwner = await isServerOwner(userId, roleRows[0].server_id);
  if (roleRows[0].is_everyone) {
    if (fields.name !== undefined || fields.color !== undefined || fields.icon_url !== undefined || fields.hoist !== undefined || fields.mentionable !== undefined || fields.position !== undefined) {
      throw new Error('@everyone name, color, hoist, mentionable and position are fixed.');
    }
  } else {
    await assertCanManageRole(userId, roleRows[0].server_id, { id: roleId, position: Number(roleRows[0].position || 0), is_everyone: false });
    if (fields.position !== undefined && !actorIsOwner) {
      const actorPos = await highestRolePosition(userId, roleRows[0].server_id);
      if (Number.isFinite(actorPos) && Number(fields.position) > actorPos) {
        throw new Error('You cannot move a role above your highest role.');
      }
    }
  }
  if (fields.permissions !== undefined && !actorIsOwner) {
    assertPermissionSubset(bits, parsePermissionBits(fields.permissions));
  }
  const sets = [];
  const args = [];
  if (fields.name !== undefined) {
    const name = String(fields.name || '').trim();
    if (!name || name.length > 100) throw new Error('Invalid role name.');
    sets.push('name = ?'); args.push(name);
  }
  if (fields.color !== undefined) { sets.push('color = ?'); args.push(fields.color || null); }
  if (fields.icon_url !== undefined) {
    const iconUrl = typeof fields.icon_url === 'string' && fields.icon_url.length <= 2048 ? fields.icon_url : null;
    sets.push('icon_url = ?'); args.push(iconUrl);
  }
  if (fields.permissions !== undefined) { sets.push('permissions = ?'); args.push(String(BigInt(fields.permissions || 0))); }
  if (fields.hoist !== undefined) { sets.push('hoist = ?'); args.push(boolParam(!!fields.hoist)); }
  if (fields.mentionable !== undefined) { sets.push('mentionable = ?'); args.push(boolParam(!!fields.mentionable)); }
  if (fields.position !== undefined) { sets.push('position = ?'); args.push(Number(fields.position) || 0); }
  if (!sets.length) return null;
  args.push(roleId);
  await pool.execute(`UPDATE server_roles SET ${sets.join(', ')} WHERE id = ?`, args);
  if (fields.permissions !== undefined) await resyncAllServerChannels(roleRows[0].server_id);
  await audit(userId, roleRows[0].server_id, 'role.update', 'role', roleId, {
    before: {
      name: roleRows[0].name,
      color: roleRows[0].color ?? null,
      permissions: String(roleRows[0].permissions || 0),
      hoist: !!roleRows[0].hoist,
      mentionable: !!roleRows[0].mentionable,
    },
    after: { ...fields, permissions: fields.permissions !== undefined ? String(fields.permissions) : undefined },
  });
  return null;
}

export async function deleteRole(userId, roleId) {
  const [roleRows] = await pool.execute('SELECT server_id, is_everyone, name, position FROM server_roles WHERE id = ?', [roleId]);
  if (!roleRows.length) throw new Error('Role not found.');
  if (roleRows[0].is_everyone) throw new Error('The @everyone role cannot be deleted.');
  const bits = await computeServerPermissions(userId, roleRows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to delete roles.');
  await assertCanManageRole(userId, roleRows[0].server_id, { id: roleId, position: Number(roleRows[0].position || 0), is_everyone: false });
  await pool.execute('DELETE FROM server_roles WHERE id = ?', [roleId]);
  await resyncAllServerChannels(roleRows[0].server_id);
  await audit(userId, roleRows[0].server_id, 'role.delete', 'role', roleId, { name: roleRows[0].name });
  return null;
}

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
  if (!(await isServerOwner(userId, serverId))) {
    const actorPos = await highestRolePosition(userId, serverId);
    if (Number.isFinite(actorPos)) {
      const [roleRows] = await pool.execute(
        'SELECT id, position FROM server_roles WHERE server_id = ? AND is_everyone = FALSE',
        [serverId],
      );
      const posById = new Map(roleRows.map((r) => [r.id, Number(r.position || 0)]));
      for (const id of ids) {
        if ((posById.get(id) || 0) > actorPos) throw new Error('You cannot reorder a role above your highest role.');
      }
      for (let i = 0; i < ids.length; i++) {
        if (ids.length - i > actorPos) throw new Error('You cannot move a role above your highest role.');
      }
    }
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
    await audit(userId, serverId, 'role.reorder', 'server', serverId, { role_ids: ids });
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
    if (await isServerOwner(targetUserId, serverId)) throw new Error('Cannot change the owner\'s roles.');
  }
  const ids = [...new Set(roleIds || [])];
  await requireMembership(targetUserId, serverId);
  let roleRows = [];
  if (ids.length) {
    const [valid] = await pool.execute(
      `SELECT id, position FROM server_roles WHERE server_id = ? AND is_everyone = FALSE AND id IN (${ids.map(() => '?').join(',')})`,
      [serverId, ...ids],
    );
    roleRows = valid;
    if (valid.length !== ids.length) throw new Error('One or more roles are invalid for this server.');
  }
  if (!(await isServerOwner(userId, serverId))) {
    const actorPos = await highestRolePosition(userId, serverId);
    if (Number.isFinite(actorPos)) {
      if (targetUserId !== userId) {
        const targetPos = await highestRolePosition(targetUserId, serverId);
        if (targetPos >= actorPos) throw new Error('You cannot change roles of a member with an equal or higher role.');
      }
      const [currentRows] = await pool.execute('SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
      const current = new Set(currentRows.map((r) => r.role_id));
      const [actorRows] = await pool.execute('SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, userId]);
      const actorHeld = new Set(actorRows.map((r) => r.role_id));
      for (const role of roleRows) {
        if (current.has(role.id)) continue;
        const pos = Number(role.position || 0);
        if (pos > actorPos || (pos === actorPos && !actorHeld.has(role.id))) {
          throw new Error('You cannot assign a role at or above your highest role.');
        }
      }
    }
  }
  const [priorRows] = await pool.execute('SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  const priorRoleIds = new Set(priorRows.map((r) => r.role_id));
  await pool.execute('DELETE FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  for (const roleId of ids) {
    await pool.execute(
      'INSERT INTO server_member_roles (id, server_id, user_id, role_id) VALUES (?, ?, ?, ?)',
      [newId(), serverId, targetUserId, roleId],
    );
  }
  await resyncMemberChannelAccess(serverId, targetUserId);
  await audit(userId, serverId, 'member.roles_update', 'member', targetUserId, {
    added: ids.filter((id) => !priorRoleIds.has(id)),
    removed: [...priorRoleIds].filter((id) => !ids.includes(id)),
  });
  return null;
}

// Moderation hierarchy: nobody can kick/ban/timeout a member whose highest
// role is equal or higher than their own (owner bypasses entirely).
async function highestRolePosition(userId, serverId) {
  if (await isServerOwner(userId, serverId)) return Number.POSITIVE_INFINITY;
  const [rows] = await pool.execute(
    `SELECT COALESCE(MAX(r.position), 0) AS pos
     FROM server_member_roles smr JOIN server_roles r ON r.id = smr.role_id
     WHERE smr.server_id = ? AND smr.user_id = ?`,
    [serverId, userId],
  );
  return Number(rows[0]?.pos || 0);
}

async function assertCanModerate(actorId, serverId, targetUserId) {
  if (await isServerOwner(actorId, serverId)) return;
  const [actorPos, targetPos] = await Promise.all([
    highestRolePosition(actorId, serverId),
    highestRolePosition(targetUserId, serverId),
  ]);
  if (targetPos >= actorPos) {
    throw new Error('You cannot moderate a member with an equal or higher role.');
  }
}

// Role-management hierarchy (Discord parity): a non-owner may only manage
// roles strictly below their highest role position. A role at exactly the
// actor's top position is manageable only when the actor holds that role.
async function assertCanManageRole(actorId, serverId, role) {
  if (!role || role.is_everyone) return;
  if (await isServerOwner(actorId, serverId)) return;
  const [actorPos, heldRows] = await Promise.all([
    highestRolePosition(actorId, serverId),
    pool.execute('SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, actorId]).then(([r]) => r),
  ]);
  const held = new Set(heldRows.map((r) => r.role_id));
  const pos = Number(role.position || 0);
  if (pos > actorPos || (pos === actorPos && !held.has(role.id))) {
    throw new Error('You cannot manage a role at or above your highest role.');
  }
}

function parsePermissionBits(value) {
  try {
    return BigInt(value || 0);
  } catch {
    throw new Error('Invalid permissions.');
  }
}

function assertPermissionSubset(actorBits, requestedBits) {
  if ((requestedBits & ~actorBits) !== 0n) {
    throw new Error('You cannot grant permissions you do not have.');
  }
}

export async function kickMember(userId, serverId, targetUserId) {
  if (await isServerOwner(targetUserId, serverId)) throw new Error('Cannot kick the server owner.');
  const actorBits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(actorBits, PERMISSIONS.KICK_MEMBERS) && !(await isServerOwner(userId, serverId))) {
    throw new Error('You need Kick Members to remove members.');
  }
  await assertCanModerate(userId, serverId, targetUserId);
  await requireMembership(targetUserId, serverId);
  await removeMemberFromAllChannels(serverId, targetUserId);
  await pool.execute('DELETE FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  await pool.execute('DELETE FROM server_members WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  await audit(userId, serverId, 'member.kick', 'member', targetUserId);
  return null;
}

export async function banMember(userId, serverId, targetUserId, reason) {
  if (targetUserId === userId) throw new Error('You cannot ban yourself.');
  if (await isServerOwner(targetUserId, serverId)) throw new Error('Cannot ban the server owner.');
  const actorBits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(actorBits, PERMISSIONS.BAN_MEMBERS) && !(await isServerOwner(userId, serverId))) {
    throw new Error('You need Ban Members to ban members.');
  }
  await assertCanModerate(userId, serverId, targetUserId);
  await requireMembership(userId, serverId);
  const cleanReason = reason ? String(reason).slice(0, 500) : null;
  const [memberRows] = await pool.execute('SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  if (memberRows.length) {
    await removeMemberFromAllChannels(serverId, targetUserId);
    await pool.execute('DELETE FROM server_member_roles WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
    await pool.execute('DELETE FROM server_members WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  }
  await pool.execute(
    'INSERT IGNORE INTO server_bans (id, server_id, user_id, banned_by, reason) VALUES (?, ?, ?, ?, ?)',
    [newId(), serverId, targetUserId, userId, cleanReason],
  );
  await pool.execute(
    'UPDATE server_bans SET banned_by = ?, reason = ? WHERE server_id = ? AND user_id = ?',
    [userId, cleanReason, serverId, targetUserId],
  );
  await audit(userId, serverId, 'member.ban', 'member', targetUserId, cleanReason ? { reason: cleanReason } : {});
  return null;
}

export async function unbanMember(userId, serverId, targetUserId) {
  const actorBits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(actorBits, PERMISSIONS.BAN_MEMBERS) && !(await isServerOwner(userId, serverId))) {
    throw new Error('You need Ban Members to unban members.');
  }
  await requireMembership(userId, serverId);
  await pool.execute('DELETE FROM server_bans WHERE server_id = ? AND user_id = ?', [serverId, targetUserId]);
  await audit(userId, serverId, 'member.unban', 'member', targetUserId);
  return null;
}

export async function listBannedMembers(userId, serverId) {
  const actorBits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(actorBits, PERMISSIONS.BAN_MEMBERS) && !hasPerm(actorBits, PERMISSIONS.MANAGE_GUILD) && !(await isServerOwner(userId, serverId))) {
    throw new Error('You need Ban Members to view banned members.');
  }
  await requireMembership(userId, serverId);
  const [rows] = await readPool().execute(
    `SELECT b.id, b.user_id, b.reason, b.created_at, b.banned_by,
            p.username, p.display_name, p.avatar_url
     FROM server_bans b JOIN profiles p ON p.id = b.user_id
     WHERE b.server_id = ? ORDER BY b.created_at DESC`,
    [serverId],
  );
  return rows;
}

export async function timeoutMember(userId, serverId, targetUserId, minutes) {
  if (targetUserId === userId) throw new Error('You cannot time out yourself.');
  if (await isServerOwner(targetUserId, serverId)) throw new Error('Cannot time out the server owner.');
  const actorBits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(actorBits, PERMISSIONS.MODERATE_MEMBERS) && !(await isServerOwner(userId, serverId))) {
    throw new Error('You need Moderate Members to time out members.');
  }
  await assertCanModerate(userId, serverId, targetUserId);
  await requireMembership(userId, serverId);
  await requireMembership(targetUserId, serverId);
  const safeMinutes = Math.max(0, Math.min(40320, Number(minutes) || 0));
  const until = safeMinutes > 0
    ? new Date(Date.now() + safeMinutes * 60_000).toISOString().slice(0, 19).replace('T', ' ')
    : null;
  await pool.execute('UPDATE server_members SET timeout_until = ? WHERE server_id = ? AND user_id = ?', [until, serverId, targetUserId]);
  await audit(userId, serverId, safeMinutes > 0 ? 'member.timeout' : 'member.timeout_remove', 'member', targetUserId, safeMinutes > 0 ? { minutes: safeMinutes } : {});
  return null;
}

export async function setMemberNickname(userId, serverId, targetUserId, nickname) {
  const bits = await computeServerPermissions(userId, serverId);
  const canManage = hasPerm(bits, PERMISSIONS.MANAGE_NICKNAMES);
  if (targetUserId !== userId && !canManage) throw new Error('You cannot change this nickname.');
  await requireMembership(userId, serverId);
  if (targetUserId !== userId) await requireMembership(targetUserId, serverId);
  if (targetUserId === userId) {
    if (!(await isServerOwner(userId, serverId)) && !hasPerm(bits, PERMISSIONS.CHANGE_NICKNAME)) {
      throw new Error('You need Change Nickname to change your nickname.');
    }
  } else {
    if (await isServerOwner(targetUserId, serverId) && !(await isServerOwner(userId, serverId))) {
      throw new Error('You cannot change the server owner\'s nickname.');
    }
    await assertCanModerate(userId, serverId, targetUserId);
  }
  const clean = nickname == null ? null : String(nickname).trim().slice(0, 80) || null;
  await pool.execute(
    'UPDATE server_members SET nickname = ? WHERE server_id = ? AND user_id = ?',
    [clean, serverId, targetUserId],
  );
  await audit(userId, serverId, 'member.nickname_update', 'member', targetUserId, { nickname: clean });
  return null;
}

export async function transferOwnership(userId, serverId, targetUserId) {
  if (!(await isServerOwner(userId, serverId))) throw new Error('Only the owner can transfer ownership.');
  await requireMembership(targetUserId, serverId);
  await pool.execute('UPDATE servers SET owner_id = ? WHERE id = ?', [targetUserId, serverId]);
  await resyncMemberChannelAccess(serverId, userId);
  await resyncMemberChannelAccess(serverId, targetUserId);
  await audit(userId, serverId, 'ownership.transfer', 'member', targetUserId);
  return null;
}

export async function setChannelOverwrite(userId, channelId, target, allow, deny) {
  const [convRows] = await pool.execute('SELECT server_id FROM conversations WHERE id = ? AND kind = \'channel\'', [channelId]);
  const serverId = convRows[0]?.server_id;
  if (!serverId) throw new Error('Channel not found.');
  const bits = await computeServerPermissions(userId, serverId);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit permissions.');

  const isRole = !!target.role_id;
  const targetId = isRole ? target.role_id : target.member_id;
  if (isRole) {
    const [role] = await pool.execute('SELECT id, position, is_everyone FROM server_roles WHERE id = ? AND server_id = ?', [targetId, serverId]);
    if (!role.length) throw new Error('Role not found.');
    await assertCanManageRole(userId, serverId, { id: targetId, position: Number(role[0].position || 0), is_everyone: !!role[0].is_everyone });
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

  await resyncChannelMembers(channelId, serverId);
  await audit(userId, serverId, 'channel.permission_update', 'channel', channelId, { target, allow: String(allow), deny: String(deny) });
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
    `SELECT o.conversation_id, o.role_id, c.server_id FROM channel_overwrites o
     JOIN conversations c ON c.id = o.conversation_id WHERE o.id = ?`,
    [overwriteId],
  );
  if (!rows.length) throw new Error('Overwrite not found.');
  const bits = await computeServerPermissions(userId, rows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit permissions.');
  if (rows[0].role_id) {
    const [role] = await pool.execute('SELECT id, position, is_everyone FROM server_roles WHERE id = ?', [rows[0].role_id]);
    if (role.length) await assertCanManageRole(userId, rows[0].server_id, { id: rows[0].role_id, position: Number(role[0].position || 0), is_everyone: !!role[0].is_everyone });
  }
  await pool.execute('DELETE FROM channel_overwrites WHERE id = ?', [overwriteId]);
  await resyncChannelMembers(rows[0].conversation_id, rows[0].server_id);
  await audit(userId, rows[0].server_id, 'channel.permission_update', 'channel', rows[0].conversation_id, { overwrite_id: overwriteId, removed: true });
  return { conversation_id: rows[0].conversation_id, server_id: rows[0].server_id };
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
  const [threads] = await connection.execute(
    `SELECT c.id AS id FROM conversations c
     JOIN messages m ON m.id = c.thread_parent_message_id
     WHERE m.conversation_id = ? AND c.kind = 'thread' AND c.is_private = FALSE`,
    [channelId],
  );
  for (const thread of threads) {
    const [existingThread] = await connection.execute('SELECT user_id FROM conversation_members WHERE conversation_id = ?', [thread.id]);
    for (const row of existingThread) {
      if (!allowed.has(row.user_id)) {
        await connection.execute('DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [thread.id, row.user_id]);
      }
    }
    for (const userId of allowed) await addChannelMember(thread.id, userId, 'member', connection);
  }
}

async function resyncCategoryMembers(categoryId, serverId, connection = pool) {
  const [channels] = await connection.execute(
    "SELECT id FROM conversations WHERE server_id = ? AND category_id = ? AND kind IN ('channel', 'voice')",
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
    const [role] = await pool.execute('SELECT id, position, is_everyone FROM server_roles WHERE id = ? AND server_id = ?', [targetId, serverId]);
    if (!role.length) throw new Error('Role not found.');
    await assertCanManageRole(userId, serverId, { id: targetId, position: Number(role[0].position || 0), is_everyone: !!role[0].is_everyone });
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
  await audit(userId, serverId, 'category.permission_update', 'category', categoryId, { target, allow: String(allow), deny: String(deny) });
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
    `SELECT o.category_id, o.role_id, c.server_id FROM server_category_overwrites o
     JOIN server_categories c ON c.id = o.category_id WHERE o.id = ?`,
    [overwriteId],
  );
  if (!rows.length) throw new Error('Overwrite not found.');
  const bits = await computeServerPermissions(userId, rows[0].server_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_ROLES)) throw new Error('You need Manage Roles to edit permissions.');
  if (rows[0].role_id) {
    const [role] = await pool.execute('SELECT id, position, is_everyone FROM server_roles WHERE id = ?', [rows[0].role_id]);
    if (role.length) await assertCanManageRole(userId, rows[0].server_id, { id: rows[0].role_id, position: Number(role[0].position || 0), is_everyone: !!role[0].is_everyone });
  }
  await pool.execute('DELETE FROM server_category_overwrites WHERE id = ?', [overwriteId]);
  await resyncCategoryMembers(rows[0].category_id, rows[0].server_id);
  await audit(userId, rows[0].server_id, 'category.permission_update', 'category', rows[0].category_id, { overwrite_id: overwriteId, removed: true });
  return { category_id: rows[0].category_id, server_id: rows[0].server_id };
}

async function serverMessageContext(messageId) {
  const [rows] = await pool.execute(
    `SELECT m.id, m.conversation_id, m.sender_id, c.server_id, c.kind
     FROM messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.id = ? LIMIT 1`,
    [messageId],
  );
  return rows[0] || null;
}

// Server-channel message moderation: authors may delete their own messages;
// deleting others' requires MANAGE_MESSAGES on that channel (the generic
// /api/data policy only ever allows the sender, plus platform admins).
export async function deleteServerMessage(userId, messageId) {
  const msg = await serverMessageContext(messageId);
  if (!msg?.server_id) throw new Error('Message not found.');
  if (msg.sender_id !== userId) {
    const bits = await computeChannelPermissions(userId, msg.conversation_id);
    if (!hasPerm(bits, PERMISSIONS.MANAGE_MESSAGES)) {
      throw new Error('You need Manage Messages to delete this message.');
    }
  }
  await pool.execute('DELETE FROM message_reactions WHERE message_id = ?', [messageId]);
  await pool.execute('DELETE FROM messages WHERE id = ?', [messageId]);
  await audit(userId, msg.server_id, 'message.delete', 'message', messageId, {
    conversation_id: msg.conversation_id,
    sender_id: msg.sender_id,
  });
  return { message_id: messageId, conversation_id: msg.conversation_id, sender_id: msg.sender_id, server_id: msg.server_id };
}

export async function setServerMessagePinned(userId, messageId, pinned) {
  const msg = await serverMessageContext(messageId);
  if (!msg?.server_id) throw new Error('Message not found.');
  const bits = await computeChannelPermissions(userId, msg.conversation_id);
  if (!hasPerm(bits, PERMISSIONS.MANAGE_MESSAGES)) {
    throw new Error('You need Manage Messages to pin messages.');
  }
  if (pinned) {
    await pool.execute(
      'UPDATE messages SET is_pinned = ?, pinned_at = CURRENT_TIMESTAMP(3), pinned_by = ? WHERE id = ?',
      [boolParam(true), userId, messageId],
    );
  } else {
    await pool.execute(
      'UPDATE messages SET is_pinned = ?, pinned_at = NULL, pinned_by = NULL WHERE id = ?',
      [boolParam(false), messageId],
    );
  }
  await audit(userId, msg.server_id, pinned ? 'message.pin' : 'message.unpin', 'message', messageId, {
    conversation_id: msg.conversation_id,
  });
  return { message_id: messageId, conversation_id: msg.conversation_id, server_id: msg.server_id, is_pinned: !!pinned };
}

export async function createThread(userId, messageId, options = {}) {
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
  if (await isTimedOut(userId, msg.server_id)) throw new Error('You are timed out and cannot create threads.');
  const bits = await computeChannelPermissions(userId, msg.conversation_id);
  if (!hasPerm(bits, PERMISSIONS.CREATE_PUBLIC_THREADS) || !hasPerm(bits, PERMISSIONS.SEND_MESSAGES) || !hasPerm(bits, PERMISSIONS.READ_MESSAGE_HISTORY)) {
    throw new Error('You cannot start a thread in this channel.');
  }
  if (options.private && !hasPerm(bits, PERMISSIONS.CREATE_PRIVATE_THREADS)) {
    throw new Error('You need Create Private Threads to start a private thread.');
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
      `INSERT INTO conversations (id, is_group, name, created_by, server_id, kind, position, topic, thread_parent_message_id, is_private)
       VALUES (?, FALSE, ?, ?, ?, 'thread', ?, NULL, ?, ?)`,
      [threadId, snippet, userId, msg.server_id, Number(posRows[0].next_pos), messageId, boolParam(!!options.private)],
    );
    const [members] = await connection.execute(
      'SELECT user_id, role FROM conversation_members WHERE conversation_id = ?',
      [msg.conversation_id],
    );
    let threadMembers = members;
    if (options.private) {
      const invited = new Set((Array.isArray(options.member_ids) ? options.member_ids : []).map(String));
      const staffIds = new Set();
      for (const m of members) {
        if (m.user_id === userId || invited.has(m.user_id)) continue;
        const memberBits = await computeChannelPermissions(m.user_id, msg.conversation_id, connection);
        if (hasPerm(memberBits, PERMISSIONS.MANAGE_MESSAGES)) staffIds.add(m.user_id);
      }
      threadMembers = members.filter((m) => m.user_id === userId || invited.has(m.user_id) || staffIds.has(m.user_id));
    }
    for (const m of threadMembers) {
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
    await audit(userId, msg.server_id, 'thread.create', 'thread', threadId, {
      parent_message_id: messageId,
      parent_channel_id: msg.conversation_id,
      private: !!options.private,
    });
    return { thread_id: threadId, existing: false };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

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
  await audit(userId, serverId, 'emoji.create', 'emoji', id, { name: clean });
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
  await audit(userId, serverId, 'emoji.delete', 'emoji', emojiId, { name });
  return null;
}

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
  await audit(userId, serverId, 'sticker.create', 'sticker', id, { name: clean });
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
  await audit(userId, serverId, 'sticker.delete', 'sticker', stickerId, { name });
  return null;
}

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

export async function listServerAuditLog(userId, serverId, limit = 50, offset = 0) {
  await requireMembership(userId, serverId);
  const isOwner = await isServerOwner(userId, serverId);
  if (!isOwner) {
    const bits = await computeServerPermissions(userId, serverId);
    if (!hasPerm(bits, PERMISSIONS.VIEW_AUDIT_LOG) && !hasPerm(bits, PERMISSIONS.MANAGE_GUILD)) {
      throw new Error('You need View Audit Log to see the audit log.');
    }
  }
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 50));
  const safeOffset = Math.max(0, Math.min(10000, Number(offset) || 0));
  const [rows] = await readPool().execute(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.details, a.created_at,
            p.username AS actor_username, p.display_name AS actor_display_name, p.avatar_url AS actor_avatar_url
     FROM server_audit_log a LEFT JOIN profiles p ON p.id = a.actor_id
     WHERE a.server_id = ? ORDER BY a.created_at DESC LIMIT ? OFFSET ?`,
    [serverId, safeLimit, safeOffset],
  );
  return rows.map((r) => ({ ...r, details: r.details ? safeJson(r.details) : null }));
}

function safeJson(value) {
  try { return JSON.parse(value); } catch { return null; }
}
