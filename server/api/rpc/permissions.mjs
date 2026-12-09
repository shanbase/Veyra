import { pool } from '../../core/db.mjs';

export const PERMISSIONS = {
  CREATE_INSTANT_INVITE: 1n << 0n,
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  ADD_REACTIONS: 1n << 6n,
  VIEW_AUDIT_LOG: 1n << 7n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  ATTACH_FILES: 1n << 15n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MENTION_EVERYONE: 1n << 17n,
  USE_EXTERNAL_EMOJIS: 1n << 18n,
  CHANGE_NICKNAME: 1n << 26n,
  MANAGE_NICKNAMES: 1n << 27n,
  MANAGE_ROLES: 1n << 28n,
  MANAGE_WEBHOOKS: 1n << 29n,
  MANAGE_GUILD_EXPRESSIONS: 1n << 30n,
  CREATE_PUBLIC_THREADS: 1n << 35n,
  CREATE_PRIVATE_THREADS: 1n << 36n,
  SEND_MESSAGES_IN_THREADS: 1n << 38n,
  MODERATE_MEMBERS: 1n << 40n,
};

export const DEFAULT_EVERYONE_PERMISSIONS =
  PERMISSIONS.VIEW_CHANNEL |
  PERMISSIONS.SEND_MESSAGES |
  PERMISSIONS.READ_MESSAGE_HISTORY |
  PERMISSIONS.ADD_REACTIONS |
  PERMISSIONS.EMBED_LINKS |
  PERMISSIONS.ATTACH_FILES |
  PERMISSIONS.USE_EXTERNAL_EMOJIS |
  PERMISSIONS.CHANGE_NICKNAME |
  PERMISSIONS.CREATE_PUBLIC_THREADS |
  PERMISSIONS.SEND_MESSAGES_IN_THREADS;

export const OWNER_PERMISSIONS = Object.values(PERMISSIONS).reduce((acc, bit) => acc | bit, 0n);

export async function isServerOwner(userId, serverId, connection = pool) {
  const [rows] = await connection.execute(
    'SELECT 1 FROM servers WHERE id = ? AND owner_id = ? LIMIT 1',
    [serverId, userId],
  );
  return rows.length > 0;
}

function timeoutTime(value) {
  if (value == null) return null;
  if (value instanceof Date) return value.getTime();
  const text = String(value).trim();
  if (!text) return null;
  const normalized = /^[0-9]{4}-[0-9]{2}-[0-9]{2} /.test(text) && !/(Z|[+-][0-9]{2}:?[0-9]{2})$/.test(text)
    ? `${text.replace(' ', 'T')}Z`
    : text;
  const time = new Date(normalized).getTime();
  return Number.isNaN(time) ? null : time;
}

// A member is timed out while server_members.timeout_until is in the future.
// The server owner is exempt (ownership can never be timed out by others).
export async function isTimedOut(userId, serverId, connection = pool) {
  if (!userId || !serverId) return false;
  if (await isServerOwner(userId, serverId, connection)) return false;
  const [rows] = await connection.execute(
    'SELECT timeout_until FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  const time = timeoutTime(rows[0]?.timeout_until);
  return time != null && time > Date.now();
}

export async function serverRole(userId, serverId, connection = pool) {
  const [rows] = await connection.execute(
    'SELECT id FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  return rows.length ? 'member' : null;
}

function aggregateOverwrites(rows, userId, everyoneRoleId, myRoleIds) {
  let roleAllow = 0n, roleDeny = 0n, memberAllow = 0n, memberDeny = 0n;
  let everyoneAllow = 0n, everyoneDeny = 0n;
  for (const ow of rows) {
    const allow = BigInt(ow.allow || 0), deny = BigInt(ow.deny || 0);
    if (ow.member_id) {
      if (ow.member_id === userId) { memberAllow |= allow; memberDeny |= deny; }
    } else if (ow.role_id) {
      if (ow.role_id === everyoneRoleId) { everyoneAllow |= allow; everyoneDeny |= deny; }
      else if (myRoleIds.has(ow.role_id)) { roleAllow |= allow; roleDeny |= deny; }
    }
  }
  return { everyoneAllow, everyoneDeny, roleAllow, roleDeny, memberAllow, memberDeny };
}

function applyOverwriteLayer(bits, agg) {
  if (!agg) return bits;
  bits &= ~agg.everyoneDeny; bits |= agg.everyoneAllow;
  bits &= ~agg.roleDeny; bits |= agg.roleAllow;
  bits &= ~agg.memberDeny; bits |= agg.memberAllow;
  return bits;
}

export async function computeChannelPermissions(userId, channelId, connection = pool) {
  const [convRows] = await connection.execute(
    'SELECT server_id, category_id, kind, thread_parent_message_id, is_private FROM conversations WHERE id = ? AND kind IN (\'channel\',\'thread\',\'voice\') LIMIT 1',
    [channelId],
  );
  const serverId = convRows[0]?.server_id;
  if (!serverId) return 0n;
  // Threads inherit parent channel permissions (including category
  // overwrites), then additionally require SEND_MESSAGES_IN_THREADS to post.
  if (convRows[0]?.kind === 'thread' && convRows[0]?.thread_parent_message_id) {
    const [parentRows] = await connection.execute(
      'SELECT conversation_id FROM messages WHERE id = ? LIMIT 1',
      [convRows[0].thread_parent_message_id],
    );
    const parentId = parentRows[0]?.conversation_id;
    if (parentId && parentId !== channelId) {
      const parentBits = await computeChannelPermissions(userId, parentId, connection);
      if (convRows[0].is_private && !hasPerm(parentBits, PERMISSIONS.ADMINISTRATOR)) {
        const [mem] = await connection.execute(
          'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
          [channelId, userId],
        );
        if (!mem.length) return 0n;
      }
      return hasPerm(parentBits, PERMISSIONS.SEND_MESSAGES_IN_THREADS)
        ? parentBits
        : parentBits & ~PERMISSIONS.SEND_MESSAGES;
    }
  }
  const categoryId = convRows[0]?.category_id || null;

  if (await isServerOwner(userId, serverId, connection)) return OWNER_PERMISSIONS;

  const [memberRows] = await connection.execute(
    'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  if (!memberRows.length) return 0n;

  const [roleRows] = await connection.execute(
    `SELECT r.permissions FROM server_roles r
     WHERE r.server_id = ? AND (r.is_everyone = TRUE OR r.id IN (
       SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?
     ))`,
    [serverId, serverId, userId],
  );
  let bits = 0n;
  for (const row of roleRows) bits |= BigInt(row.permissions || 0);

  if (hasPerm(bits, PERMISSIONS.ADMINISTRATOR)) return OWNER_PERMISSIONS;

  const [overwrites] = await connection.execute(
    `SELECT allow, deny, role_id, member_id FROM channel_overwrites WHERE conversation_id = ?`,
    [channelId],
  );
  const needsLayers = overwrites.length > 0 || categoryId;
  if (needsLayers) {
    const [myRoles, everyoneRows] = await Promise.all([
      connection.execute(
        'SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?',
        [serverId, userId],
      ).then(([r]) => r),
      connection.execute(
        'SELECT id FROM server_roles WHERE server_id = ? AND is_everyone = TRUE LIMIT 1',
        [serverId],
      ).then(([r]) => r),
    ]);
    const myRoleIds = new Set(myRoles.map((r) => r.role_id));
    const everyoneRoleId = everyoneRows[0]?.id || null;
    if (categoryId) {
      const [catOverwrites] = await connection.execute(
        'SELECT allow, deny, role_id, member_id FROM server_category_overwrites WHERE category_id = ?',
        [categoryId],
      );
      if (catOverwrites.length) {
        bits = applyOverwriteLayer(bits, aggregateOverwrites(catOverwrites, userId, everyoneRoleId, myRoleIds));
      }
    }
    if (overwrites.length) {
      bits = applyOverwriteLayer(bits, aggregateOverwrites(overwrites, userId, everyoneRoleId, myRoleIds));
    }
  }
  // Timed-out members lose interaction permissions in every channel, even
  // where an overwrite would otherwise allow them.
  if (await isTimedOut(userId, serverId, connection)) {
    bits &= ~(PERMISSIONS.SEND_MESSAGES | PERMISSIONS.ADD_REACTIONS | PERMISSIONS.SEND_MESSAGES_IN_THREADS | PERMISSIONS.CREATE_PUBLIC_THREADS | PERMISSIONS.CREATE_PRIVATE_THREADS);
  }
  return bits;
}

export async function computeServerChannelPermissions(userId, serverId, channelIds, connection = pool) {
  const result = new Map();
  if (!channelIds.length) return result;
  const empty = () => { for (const id of channelIds) result.set(id, 0n); };

  if (await isServerOwner(userId, serverId, connection)) {
    for (const id of channelIds) result.set(id, OWNER_PERMISSIONS);
    return result;
  }
  const [memberRows] = await connection.execute(
    'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  if (!memberRows.length) { empty(); return result; }

  const [roleRows] = await connection.execute(
    `SELECT r.permissions, r.is_everyone FROM server_roles r
     WHERE r.server_id = ? AND (r.is_everyone = TRUE OR r.id IN (
       SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?
     ))`,
    [serverId, serverId, userId],
  );
  let baseBits = 0n;
  for (const row of roleRows) baseBits |= BigInt(row.permissions || 0);
  if (hasPerm(baseBits, PERMISSIONS.ADMINISTRATOR)) {
    for (const id of channelIds) result.set(id, OWNER_PERMISSIONS);
    return result;
  }
  const timedOut = await isTimedOut(userId, serverId, connection);

  const [everyoneRows] = await connection.execute(
    'SELECT id FROM server_roles WHERE server_id = ? AND is_everyone = TRUE LIMIT 1',
    [serverId],
  );
  const everyoneRoleId = everyoneRows[0]?.id || null;
  const [myRoleRows] = await connection.execute(
    'SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?',
    [serverId, userId],
  );
  const myRoleIds = new Set(myRoleRows.map((r) => r.role_id));

  const [overwrites] = await connection.execute(
    `SELECT conversation_id, allow, deny, role_id, member_id
     FROM channel_overwrites
     WHERE conversation_id IN (${channelIds.map(() => '?').join(',')})`,
    channelIds,
  );

  const [catRows] = await connection.execute(
    `SELECT id, category_id FROM conversations WHERE id IN (${channelIds.map(() => '?').join(',')})`,
    channelIds,
  );
  const categoryByChannel = new Map(catRows.map((r) => [r.id, r.category_id || null]));
  const categoryIds = [...new Set([...categoryByChannel.values()].filter(Boolean))];
  const catOverwrites = categoryIds.length
    ? (await connection.execute(
        `SELECT category_id, allow, deny, role_id, member_id
         FROM server_category_overwrites
         WHERE category_id IN (${categoryIds.map(() => '?').join(',')})`,
        categoryIds,
      ))[0]
    : [];
  const catByCategory = new Map();
  for (const ow of catOverwrites) {
    if (!catByCategory.has(ow.category_id)) catByCategory.set(ow.category_id, []);
    catByCategory.get(ow.category_id).push(ow);
  }

  const byChannel = new Map();
  for (const ow of overwrites) {
    if (!byChannel.has(ow.conversation_id)) {
      byChannel.set(ow.conversation_id, { everyoneAllow: 0n, everyoneDeny: 0n, roleAllow: 0n, roleDeny: 0n, memberAllow: 0n, memberDeny: 0n });
    }
    const agg = byChannel.get(ow.conversation_id);
    const allow = BigInt(ow.allow || 0), deny = BigInt(ow.deny || 0);
    if (ow.member_id) {
      if (ow.member_id === userId) { agg.memberAllow |= allow; agg.memberDeny |= deny; }
    } else if (ow.role_id) {
      if (ow.role_id === everyoneRoleId) { agg.everyoneAllow |= allow; agg.everyoneDeny |= deny; }
      else if (myRoleIds.has(ow.role_id)) { agg.roleAllow |= allow; agg.roleDeny |= deny; }
    }
  }
  for (const id of channelIds) {
    let bits = baseBits;
    const catId = categoryByChannel.get(id);
    if (catId && catByCategory.has(catId)) {
      bits = applyOverwriteLayer(bits, aggregateOverwrites(catByCategory.get(catId), userId, everyoneRoleId, myRoleIds));
    }
    const agg = byChannel.get(id);
    if (agg) {
      bits = applyOverwriteLayer(bits, agg);
    }
    if (timedOut) {
      bits &= ~(PERMISSIONS.SEND_MESSAGES | PERMISSIONS.ADD_REACTIONS | PERMISSIONS.SEND_MESSAGES_IN_THREADS | PERMISSIONS.CREATE_PUBLIC_THREADS | PERMISSIONS.CREATE_PRIVATE_THREADS);
    }
    result.set(id, bits);
  }
  return result;
}

export async function computeServerPermissions(userId, serverId, connection = pool) {
  if (await isServerOwner(userId, serverId, connection)) return OWNER_PERMISSIONS;
  const [memberRows] = await connection.execute(
    'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
    [serverId, userId],
  );
  if (!memberRows.length) return 0n;
  const [roleRows] = await connection.execute(
    `SELECT r.permissions FROM server_roles r
     WHERE r.server_id = ? AND (r.is_everyone = TRUE OR r.id IN (
       SELECT role_id FROM server_member_roles WHERE server_id = ? AND user_id = ?
     ))`,
    [serverId, serverId, userId],
  );
  let bits = 0n;
  for (const row of roleRows) bits |= BigInt(row.permissions || 0);
  if (hasPerm(bits, PERMISSIONS.ADMINISTRATOR)) return OWNER_PERMISSIONS;
  return bits;
}

export function hasPerm(bits, perm) {
  return (bits & perm) === perm;
}
