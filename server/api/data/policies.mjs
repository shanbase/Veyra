import { cachedUserRoles } from '../../services/redis.mjs';

export async function isAdmin(userId) {
  return (await cachedUserRoles(userId)).admin;
}

export async function isSuperAdmin(userId) {
  return (await cachedUserRoles(userId)).super;
}

function membershipExists(userId, conversationColumn = 'conversation_id') {
  return `EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = t.${conversationColumn} AND cm.user_id = ?)`;
}

export async function policy(table, userId, operation) {
  const admin = await isAdmin(userId);
  const owner = {
    profiles: ['id'], user_roles: ['user_id'], friend_requests: ['sender_id', 'receiver_id'],
    blocked_users: ['blocker_id'], pinned_conversations: ['user_id'],
    notification_preferences: ['user_id'], notification_digest_state: ['user_id'],
    native_push_tokens: ['user_id'],
  };

  if (table === 'message_reports') {
    if (admin) return { sql: '1 = 1', args: [] };
    // Reports are write-only for regular users — nobody reads other people's
    // reports back through the generic data API.
    return operation === 'insert'
      ? { sql: 'reporter_id = ?', args: [userId] }
      : { sql: '1 = 0', args: [] };
  }
  if (table === 'admin_logs') return admin
    ? { sql: operation === 'insert' ? '1 = 1' : '1 = 1', args: [] }
    : { sql: '1 = 0', args: [] };
  if (table === 'profiles') return operation === 'select'
    ? { sql: '1 = 1', args: [] }
    : { sql: 'id = ?', args: [userId] };
  if (table === 'profile_links') {
    // Links are public profile content; only the owner writes them.
    return operation === 'select'
      ? { sql: '1 = 1', args: [] }
      : { sql: 'user_id = ?', args: [userId] };
  }
  if (table === 'profile_friend_codes') {
    // The code is a bearer credential: owner reads it for the QR card, but
    // every mutation goes through the friend-code RPCs so rotation rate
    // limits and redeem rules cannot be bypassed via the generic data API.
    return operation === 'select'
      ? { sql: 'user_id = ?', args: [userId] }
      : { sql: '1 = 0', args: [] };
  }
  if (table === 'user_roles') return await isSuperAdmin(userId)
    ? { sql: '1 = 1', args: [] }
    : { sql: 'user_id = ?', args: [userId] };
  if (table === 'announcement_messages') return operation === 'select' || admin
    ? { sql: '1 = 1', args: [] }
    : { sql: '1 = 0', args: [] };
  if (table === 'global_messages' && operation === 'select') return { sql: '1 = 1', args: [] };
  if (table === 'global_messages') return admin
    ? { sql: '1 = 1', args: [] }
    : { sql: 'sender_id = ?', args: [userId] };
  if (table === 'conversations') {
    // Server channels are created only through the server RPCs — the generic
    // data API must never mint or mutate rows with server_id set.
    if (operation === 'insert') return { sql: 'created_by = ? AND server_id IS NULL', args: [userId] };
    if (admin) return { sql: '1 = 1', args: [] };
    if (operation === 'select') return { sql: membershipExists(userId), args: [userId] };
    return { sql: `t.server_id IS NULL AND EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = t.id AND cm.user_id = ? AND cm.role IN ('owner','admin'))`, args: [userId] };
  }
  if (table === 'conversation_members') {
    if (operation === 'insert') return admin
      ? { sql: '1 = 1', args: [] }
      : { sql: `(user_id = ? AND EXISTS (SELECT 1 FROM conversations c WHERE c.id = t.conversation_id AND c.created_by = ? AND c.server_id IS NULL)) OR (EXISTS (SELECT 1 FROM conversations c2 WHERE c2.id = t.conversation_id AND c2.server_id IS NULL) AND EXISTS (SELECT 1 FROM conversation_members mine WHERE mine.conversation_id = t.conversation_id AND mine.user_id = ? AND mine.role IN ('owner','admin')))`, args: [userId, userId, userId] };
    if (admin) return { sql: '1 = 1', args: [] };
    if (operation === 'select') return { sql: `(${membershipExists(userId)} OR user_id = ?)`, args: [userId, userId] };
    // Members may update their own row (e.g. toggling `muted`); sensitive
    // columns (role, ids, joined_at) are blocked by protectedColumns anyway.
    // Deletes and the owner/admin branch exclude server channels — channel
    // membership is managed exclusively by the server RPCs.
    if (operation === 'delete') {
      return { sql: `EXISTS (SELECT 1 FROM conversations c4 WHERE c4.id = t.conversation_id AND c4.server_id IS NULL) AND (user_id = ? OR EXISTS (SELECT 1 FROM conversation_members mine WHERE mine.conversation_id = t.conversation_id AND mine.user_id = ? AND mine.role IN ('owner','admin')))`, args: [userId, userId] };
    }
    return { sql: `user_id = ? OR (EXISTS (SELECT 1 FROM conversations c3 WHERE c3.id = t.conversation_id AND c3.server_id IS NULL) AND EXISTS (SELECT 1 FROM conversation_members mine WHERE mine.conversation_id = t.conversation_id AND mine.user_id = ? AND mine.role IN ('owner','admin')))`, args: [userId, userId] };
  }
  if (table === 'friend_requests') {
    if (admin) return { sql: '1 = 1', args: [] };
    if (operation === 'select' || operation === 'delete') return { sql: '(sender_id = ? OR receiver_id = ?)', args: [userId, userId] };
    return { sql: operation === 'insert' ? 'sender_id = ?' : 'receiver_id = ?', args: [userId] };
  }
  if (table === 'messages') return admin
    ? { sql: '1 = 1', args: [] }
    : operation === 'select'
      ? { sql: membershipExists(userId), args: [userId] }
      : { sql: `sender_id = ? AND ${membershipExists(userId)}`, args: [userId, userId] };
  if (table === 'message_reactions') {
    if (admin) return { sql: '1 = 1', args: [] };
    // message_id is polymorphic: a reaction is visible when the target is a DM
    // message in a conversation the user belongs to, or any global/announcement
    // message (those channels are readable by everyone).
    return operation === 'select'
      ? { sql: `(EXISTS (SELECT 1 FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id WHERE m.id = t.message_id AND cm.user_id = ?) OR EXISTS (SELECT 1 FROM global_messages g WHERE g.id = t.message_id) OR EXISTS (SELECT 1 FROM announcement_messages a WHERE a.id = t.message_id))`, args: [userId] }
      : { sql: 'user_id = ?', args: [userId] };
  }
  if (table === 'servers') {
    // Readable by members; all mutations go through the server RPCs so owner/
    // permission checks can't be bypassed via the generic data API.
    if (operation === 'select') {
      return { sql: 'EXISTS (SELECT 1 FROM server_members sm WHERE sm.server_id = t.id AND sm.user_id = ?)', args: [userId] };
    }
    return admin ? { sql: '1 = 1', args: [] } : { sql: '1 = 0', args: [] };
  }
  if (table === 'server_members') {
    if (operation === 'select') {
      return { sql: `(user_id = ? OR EXISTS (SELECT 1 FROM server_members mine WHERE mine.server_id = t.server_id AND mine.user_id = ?))`, args: [userId, userId] };
    }
    return admin ? { sql: '1 = 1', args: [] } : { sql: '1 = 0', args: [] };
  }
  if (table === 'server_roles' || table === 'server_categories') {
    if (operation === 'select') {
      return { sql: 'EXISTS (SELECT 1 FROM server_members sm WHERE sm.server_id = t.server_id AND sm.user_id = ?)', args: [userId] };
    }
    return admin ? { sql: '1 = 1', args: [] } : { sql: '1 = 0', args: [] };
  }
  if (table === 'server_member_roles') {
    if (operation === 'select') {
      return { sql: 'EXISTS (SELECT 1 FROM server_members sm WHERE sm.server_id = t.server_id AND sm.user_id = ?)', args: [userId] };
    }
    return admin ? { sql: '1 = 1', args: [] } : { sql: '1 = 0', args: [] };
  }
  if (table === 'server_invites') {
    if (operation === 'select') {
      return { sql: 'EXISTS (SELECT 1 FROM server_members sm WHERE sm.server_id = t.server_id AND sm.user_id = ?)', args: [userId] };
    }
    return admin ? { sql: '1 = 1', args: [] } : { sql: '1 = 0', args: [] };
  }
  if (table === 'channel_overwrites') {
    if (operation === 'select') {
      return { sql: `EXISTS (SELECT 1 FROM conversations c JOIN server_members sm ON sm.server_id = c.server_id WHERE c.id = t.conversation_id AND sm.user_id = ?)`, args: [userId] };
    }
    return admin ? { sql: '1 = 1', args: [] } : { sql: '1 = 0', args: [] };
  }
  if (table === 'polls') {
    if (admin) return { sql: '1 = 1', args: [] };
    return operation === 'select'
      ? { sql: `(conversation_id IS NULL OR ${membershipExists(userId)})`, args: [userId] }
      : { sql: 'created_by = ?', args: [userId] };
  }
  if (table === 'poll_options' || table === 'poll_votes') {
    if (admin) return { sql: '1 = 1', args: [] };
    if (table === 'poll_votes' && operation !== 'select') return { sql: 'user_id = ?', args: [userId] };
    const extra = table === 'poll_options' && operation !== 'select' ? ' AND p.created_by = ?' : '';
    return { sql: `EXISTS (SELECT 1 FROM polls p WHERE p.id = t.poll_id AND (p.conversation_id IS NULL OR EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = p.conversation_id AND cm.user_id = ?))${extra})`, args: extra ? [userId, userId] : [userId] };
  }
  if (owner[table]) {
    const cols = owner[table];
    return { sql: admin && table === 'user_roles' ? '1 = 1' : `(${cols.map((col) => `${col} = ?`).join(' OR ')})`, args: admin && table === 'user_roles' ? [] : cols.map(() => userId) };
  }
  return { sql: '1 = 0', args: [] };
}
