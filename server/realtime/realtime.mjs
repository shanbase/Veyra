import { createHmac } from 'node:crypto';
import { pool } from '../core/db.mjs';
import { acknowledgeRealtimeBatch, bumpUnreadCounts, enqueueRealtimeBatch, pendingRealtimeBatches, redisGetJson, redisSetJson } from '../services/redis.mjs';
import { publishRealtimeEvents } from './websocket-relay.mjs';

const PUBLIC_TOPIC = 'veyra-public-mariadb';
const SAFE_KEYS = new Set([
  'id', 'user_id', 'conversation_id', 'message_id', 'poll_id', 'option_id',
  'sender_id', 'receiver_id', 'blocker_id', 'blocked_id', 'group_id',
  'server_id', 'role_id', 'category_id', 'channel_id', 'member_id',
  'caller_id', 'state', 'video', 'declined_user_id',
]);
const publicTables = new Set(['global_messages', 'announcement_messages']);
const messageTables = new Set(['messages', 'global_messages', 'announcement_messages']);
const MESSAGE_EVENT_COLUMNS = new Set([
  'id', 'conversation_id', 'sender_id', 'content', 'image_url', 'reply_to_id',
  'created_at', 'read_at', 'delivered_at', 'edited_at', 'is_pinned', 'pinned_at', 'pinned_by', 'expires_at',
]);
const warnedMissingConfig = { value: false };

function serviceKey() {
  return process.env.SUPABASE_SERVICE_ROLE_KEY;
}

export function mariaDbRealtimeTopic(userId) {
  const key = serviceKey();
  if (!key) throw new Error('Set SUPABASE_SERVICE_ROLE_KEY on the API server to enable live updates.');
  const digest = createHmac('sha256', key).update(`veyra-user:${userId}`).digest('base64url').slice(0, 32);
  return `veyra-user-${digest}`;
}

const CONVERSATION_TABLES = new Set(['messages', 'message_reactions', 'polls', 'poll_options', 'poll_votes']);
const SERVER_TABLES = new Set(['servers', 'server_members', 'server_roles', 'server_member_roles', 'server_categories', 'server_invites', 'channel_overwrites', 'server_category_overwrites', 'server_emojis', 'server_stickers', 'server_bans', 'server_audit_log']);

export function mariaDbConversationTopic(conversationId) {
  const key = serviceKey();
  if (!key) throw new Error('Set SUPABASE_SERVICE_ROLE_KEY on the API server to enable live updates.');
  const digest = createHmac('sha256', key).update(`veyra-conv:${conversationId}`).digest('base64url').slice(0, 32);
  return `veyra-conv-${digest}`;
}

function collectKeys(...sources) {
  const keys = {};
  const visit = (value) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value.column === 'string' && SAFE_KEYS.has(value.column)
      && ['eq', 'is'].includes(String(value.op).toLowerCase())
      && (typeof value.value === 'string' || typeof value.value === 'number')) {
      keys[value.column] = value.value;
    }
    for (const [key, item] of Object.entries(value)) {
      if (SAFE_KEYS.has(key) && (typeof item === 'string' || typeof item === 'number')) {
        keys[key] = item;
      }
    }
  };
  sources.forEach(visit);
  return keys;
}

function cleanColumns(values) {
  const rows = Array.isArray(values) ? values : [values];
  return [...new Set(rows.flatMap((row) => row && typeof row === 'object' ? Object.keys(row) : []))]
    .filter((column) => /^[a-z_][a-z0-9_]*$/i.test(column))
    .slice(0, 40);
}

const CMEM_MEM_TTL_MS = 20_000;
const CMEM_MEM_MAX = 5000;
const conversationMemberMemory = new Map();

async function conversationMembers(conversationId, cache) {
  if (!conversationId) return [];
  if (!cache.has(conversationId)) {
    cache.set(conversationId, (async () => {
      const mem = conversationMemberMemory.get(conversationId);
      if (mem && mem.until > Date.now()) return mem.ids;
      if (mem) conversationMemberMemory.delete(conversationId);
      const redisKey = `veyra:v1:cmembers:${conversationId}`;
      const cached = await redisGetJson(redisKey);
      let ids;
      if (Array.isArray(cached)) {
        ids = cached;
      } else {
        const [rows] = await pool.execute(
          'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
          [conversationId],
        );
        ids = rows.map((row) => row.user_id);
        await redisSetJson(redisKey, ids, 20);
      }
      if (conversationMemberMemory.size >= CMEM_MEM_MAX) conversationMemberMemory.clear();
      conversationMemberMemory.set(conversationId, { ids, until: Date.now() + CMEM_MEM_TTL_MS });
      return ids;
    })());
  }
  return cache.get(conversationId);
}

async function recipientsFor(change, actorId, membershipCache) {
  const keys = collectKeys(change.values, change.filters, change.data, change.realtimeRows);
  if (publicTables.has(change.table)) return { keys, users: [], isPublic: true };

  const users = new Set(actorId ? [actorId] : []);
  let conversationId = keys.conversation_id;

  if (change.table === 'messages' && !conversationId && keys.id) {
    const [rows] = await pool.execute('SELECT conversation_id FROM messages WHERE id = ? LIMIT 1', [keys.id]);
    conversationId = rows[0]?.conversation_id;
  } else if (change.table === 'message_reactions') {
    const messageId = keys.message_id;
    if (messageId) {
      const [rows] = await pool.execute('SELECT conversation_id FROM messages WHERE id = ? LIMIT 1', [messageId]);
      conversationId = rows[0]?.conversation_id;
      if (conversationId == null) {
        const [publicRows] = await pool.execute(
          'SELECT id FROM global_messages WHERE id = ? UNION ALL SELECT id FROM announcement_messages WHERE id = ? LIMIT 1',
          [messageId, messageId],
        );
        if (publicRows.length) return { keys, users: [], isPublic: true };
      }
    }
  } else if (['polls', 'poll_votes', 'poll_options'].includes(change.table)) {
    const pollId = keys.poll_id || (change.table === 'polls' ? keys.id : null);
    if (pollId) {
      const [rows] = await pool.execute('SELECT conversation_id FROM polls WHERE id = ? LIMIT 1', [pollId]);
      conversationId = rows[0]?.conversation_id;
    }
    if (conversationId == null) return { keys, users: [], isPublic: true };
  } else if (change.table === 'conversations') {
    conversationId = conversationId || keys.id;
  } else if (SERVER_TABLES.has(change.table)) {
    let serverId = keys.server_id;
    if (!serverId && change.table === 'channel_overwrites' && keys.conversation_id) {
      const [rows] = await pool.execute('SELECT server_id FROM conversations WHERE id = ? LIMIT 1', [keys.conversation_id]);
      serverId = rows[0]?.server_id;
    }
    if (!serverId && change.table === 'server_category_overwrites' && keys.category_id) {
      const [rows] = await pool.execute('SELECT server_id FROM server_categories WHERE id = ? LIMIT 1', [keys.category_id]);
      serverId = rows[0]?.server_id;
    }
    if (!serverId && keys.id) {
      const lookups = {
        servers: 'SELECT id AS server_id FROM servers WHERE id = ?',
        server_roles: 'SELECT server_id FROM server_roles WHERE id = ?',
        server_categories: 'SELECT server_id FROM server_categories WHERE id = ?',
        server_invites: 'SELECT server_id FROM server_invites WHERE id = ?',
      };
      const sql = lookups[change.table];
      if (sql) {
        const [rows] = await pool.execute(sql, [keys.id]);
        serverId = rows[0]?.server_id;
      }
    }
    if (serverId) {
      keys.server_id = serverId;
      const [rows] = await pool.execute('SELECT user_id FROM server_members WHERE server_id = ?', [serverId]);
      for (const row of rows) users.add(row.user_id);
    }
    if (['server_members', 'server_member_roles'].includes(change.table) && keys.user_id) users.add(keys.user_id);
  } else if (change.table === 'friend_requests') {
    if ((!keys.sender_id || !keys.receiver_id) && keys.id) {
      const [rows] = await pool.execute('SELECT sender_id, receiver_id FROM friend_requests WHERE id = ? LIMIT 1', [keys.id]);
      if (rows[0]) Object.assign(keys, rows[0]);
    }
    if (keys.sender_id) users.add(keys.sender_id);
    if (keys.receiver_id) users.add(keys.receiver_id);
  } else if (change.table === 'blocked_users') {
    if (keys.blocker_id) users.add(keys.blocker_id);
    if (keys.blocked_id) users.add(keys.blocked_id);
  } else if (['profiles', 'profile_links'].includes(change.table)) {
    const profileId = keys.id || keys.user_id;
    if (profileId) {
      const [rows] = await pool.execute(
        "SELECT sender_id, receiver_id FROM friend_requests WHERE status = 'accepted' AND (sender_id = ? OR receiver_id = ?)",
        [profileId, profileId],
      );
      for (const row of rows) users.add(row.sender_id === profileId ? row.receiver_id : row.sender_id);
    }
  }

  if (conversationId) {
    keys.conversation_id = conversationId;
    for (const memberId of await conversationMembers(conversationId, membershipCache)) users.add(memberId);
  }
  if (change.table === 'conversation_members' && keys.user_id) users.add(keys.user_id);

  return { keys, users: [...users].slice(0, 1000), isPublic: false };
}

export async function publishMariaDbChanges(changes, actorId) {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = serviceKey();
  if (!url || !key) {
    if (!warnedMissingConfig.value) {
      console.warn('MariaDB live updates require server-side Supabase service credentials.');
      warnedMissingConfig.value = true;
    }
    return;
  }

  const membershipCache = new Map();
  const senderProfiles = new Map();
  const messages = [];
  try {
    for (const change of changes) {
      const scope = await recipientsFor(change, actorId, membershipCache);
      let record;
      if (messageTables.has(change.table) && (change.eventType || '').toUpperCase() === 'INSERT') {
        const source = Array.isArray(change.data) ? change.data[0] || {} : change.data || {};
        record = Object.fromEntries(Object.entries(source).filter(([column]) => MESSAGE_EVENT_COLUMNS.has(column)));
        if (typeof record.sender_id === 'string') {
          if (!senderProfiles.has(record.sender_id)) {
            const [profiles] = await pool.execute(
              'SELECT username, display_name, avatar_url FROM profiles WHERE id = ? LIMIT 1',
              [record.sender_id],
            );
            senderProfiles.set(record.sender_id, profiles[0] ? {
              username: profiles[0].username,
              display_name: profiles[0].display_name,
              avatar_url: profiles[0].avatar_url,
            } : null);
          }
          const sender = senderProfiles.get(record.sender_id);
          if (sender) record.sender = sender;
        }
      }
      const payload = {
        schema: 'public',
        table: change.table,
        eventType: change.eventType || '*',
        operation: change.operation,
        keys: scope.keys,
        columns: change.columns || cleanColumns(change.values),
        ...(scope.isPublic ? {} : { actor_id: actorId }),
        ...(record ? { record } : {}),
        refresh: true,
      };
      const convId = scope.keys.conversation_id;
      if (change.table === 'messages' && (change.eventType || '').toUpperCase() === 'INSERT' && convId != null) {
        const senderId = record?.sender_id || actorId;
        const memberIds = scope.users.filter((id) => id !== senderId);
        if (memberIds.length) void bumpUnreadCounts(memberIds, String(convId)).catch(() => {});
      }
      const useConvTopic = !scope.isPublic && convId != null && CONVERSATION_TABLES.has(change.table);
      const topics = scope.isPublic
        ? [PUBLIC_TOPIC]
        : useConvTopic
          ? [mariaDbConversationTopic(String(convId))]
          : scope.users.map(mariaDbRealtimeTopic);
      for (const topic of topics) messages.push({ topic, event: 'db-change', payload });
      if (useConvTopic) {
        const ping = {
          schema: 'public',
          table: change.table,
          eventType: change.eventType || '*',
          operation: change.operation,
          keys: {},
          columns: change.columns || [],
          actor_id: actorId,
          refresh: true,
          activity: true,
        };
        for (const memberId of scope.users) {
          messages.push({ topic: mariaDbRealtimeTopic(memberId), event: 'db-change', payload: ping });
        }
      }
    }
  } catch (error) {
    console.warn('Could not prepare MariaDB live update:', error instanceof Error ? error.message : 'database error');
    return;
  }
  if (!messages.length) return;
  await deliverBroadcasts(messages);
}

async function deliverBroadcasts(messages) {
  const wsEvents = messages.map((msg) => ({
    topic: msg.topic,
    payload: msg.payload,
    recipients: msg.payload?.actor_id ? [msg.payload.actor_id] : undefined,
  }));

  try {
    await publishRealtimeEvents(wsEvents);
  } catch (error) {
    console.warn('Failed to publish to WebSocket server:', error instanceof Error ? error.message : 'unknown error');
  }

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = serviceKey();
  if (!url || !key) {
    if (!warnedMissingConfig.value) {
      console.warn('MariaDB live updates require server-side Supabase service credentials.');
      warnedMissingConfig.value = true;
    }
    return;
  }

  const broadcast = async (batch) => {
    try {
      const response = await fetch(`${url.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: batch }),
      signal: AbortSignal.timeout(1500),
      });
      if (!response.ok) console.warn(`MariaDB live update broadcast failed (${response.status}).`);
      return response.ok;
    } catch (error) {
      console.warn('MariaDB live update broadcast failed:', error instanceof Error ? error.message : 'network error');
      return false;
    }
  };

  const queuedId = await enqueueRealtimeBatch(messages);
  if (!queuedId) {
    await broadcast(messages);
    return;
  }

  const OUTBOX_PAGE = 10;
  for (;;) {
    const pending = await pendingRealtimeBatches(OUTBOX_PAGE);
    if (!pending.length) break;
    let failed = false;
    for (const batch of pending) {
      if (!(await broadcast(batch.messages))) { failed = true; break; }
      await acknowledgeRealtimeBatch(batch.id);
    }
    if (failed || pending.length < OUTBOX_PAGE) break;
  }
}

export function changeFromDataRequest(payload, result) {
  const table = payload?.table;
  const operation = payload?.operation;
  if (typeof table !== 'string' || !['insert', 'upsert', 'update', 'delete'].includes(operation)) return null;
  if (!(result?.count > 0)) return null;

  return {
    table,
    operation,
    eventType: operation === 'insert' ? 'INSERT' : operation === 'delete' ? 'DELETE' : operation === 'update' ? 'UPDATE' : 'UPSERT',
    values: payload.values,
    filters: payload.filters,
    data: result.data,
    realtimeRows: result.realtimeRows,
  };
}

const RPC_CHANGES = {
  get_or_create_dm: (_args, result) => result ? [
    { table: 'conversations', eventType: 'INSERT', operation: 'rpc', values: { id: result } },
    { table: 'conversation_members', eventType: 'INSERT', operation: 'rpc', values: { conversation_id: result } },
  ] : [],
  create_group_chat: (_args, result) => result ? [
    { table: 'conversations', eventType: 'INSERT', operation: 'rpc', values: { id: result } },
    { table: 'conversation_members', eventType: 'INSERT', operation: 'rpc', values: { conversation_id: result } },
  ] : [],
  get_or_create_request_dm: (_args, result) => result ? [
    { table: 'conversations', eventType: 'INSERT', operation: 'rpc', values: { id: result } },
    { table: 'conversation_members', eventType: 'INSERT', operation: 'rpc', values: { conversation_id: result } },
  ] : [],
  respond_message_request: (args, result) => result === 'accepted' ? [
    { table: 'conversations', eventType: 'UPDATE', operation: 'rpc', values: { id: args._conversation_id }, columns: ['is_message_request'] },
  ] : result === 'declined' ? [
    { table: 'conversations', eventType: 'DELETE', operation: 'rpc', values: { id: args._conversation_id } },
  ] : [],
  close_dm: (args, result) => result === 'deleted' ? [
    { table: 'conversations', eventType: 'DELETE', operation: 'rpc', values: { id: args._conversation_id } },
  ] : [
    { table: 'conversation_members', eventType: 'UPDATE', operation: 'rpc', values: { conversation_id: args._conversation_id }, columns: ['closed_at'] },
  ],
  ban_server_member: (args) => [
    { table: 'server_members', eventType: 'DELETE', operation: 'rpc', values: { server_id: args._server_id, user_id: args._user_id } },
  ],
  timeout_server_member: (args) => [
    { table: 'server_members', eventType: 'UPDATE', operation: 'rpc', values: { server_id: args._server_id, user_id: args._user_id }, columns: ['timeout_until'] },
  ],
  rename_group: (args) => [{ table: 'conversations', eventType: 'UPDATE', operation: 'rpc', values: { id: args._conv }, columns: ['name'] }],
  add_group_members: (args) => [{ table: 'conversation_members', eventType: 'INSERT', operation: 'rpc', values: { conversation_id: args._conv }, columns: ['conversation_id', 'user_id'] }],
  remove_group_member: (args) => [{ table: 'conversation_members', eventType: 'DELETE', operation: 'rpc', values: { conversation_id: args._conv, user_id: args._user_id }, columns: ['conversation_id', 'user_id'] }],
  set_member_role: (args) => [{ table: 'conversation_members', eventType: 'UPDATE', operation: 'rpc', values: { conversation_id: args._conv, user_id: args._user_id }, columns: ['role'] }],
  transfer_group_ownership: (args) => [
    { table: 'conversation_members', eventType: 'UPDATE', operation: 'rpc', values: { conversation_id: args._conv, user_id: args._new_owner }, columns: ['role'] },
    { table: 'conversations', eventType: 'UPDATE', operation: 'rpc', values: { id: args._conv }, columns: ['created_by'] },
  ],
  leave_group: (args) => [
    { table: 'conversation_members', eventType: 'DELETE', operation: 'rpc', values: { conversation_id: args._conv, user_id: args._user_id }, columns: ['conversation_id'] },
    { table: 'conversations', eventType: 'UPDATE', operation: 'rpc', values: { id: args._conv }, columns: ['is_group'] },
  ],
  mark_message_read: (args) => [{ table: 'messages', eventType: 'UPDATE', operation: 'rpc', values: { id: args._message_id }, columns: ['read_at'] }],
  mark_message_delivered: (args) => [{ table: 'messages', eventType: 'UPDATE', operation: 'rpc', values: { id: args._message_id }, columns: ['delivered_at'] }],
  mark_conversation_read: (args, result) => result > 0 ? [{ table: 'messages', eventType: 'UPDATE', operation: 'rpc', values: { conversation_id: args._conversation_id }, columns: ['read_at', 'delivered_at'] }] : [],
  mark_conversation_delivered: (args) => [{ table: 'messages', eventType: 'UPDATE', operation: 'rpc', values: { conversation_id: args._conversation_id }, columns: ['delivered_at'] }],
  redeem_friend_code: (args, result) => result?.friend_request_id ? [
    {
      table: 'friend_requests',
      eventType: 'INSERT',
      operation: 'rpc',
      values: { id: result.friend_request_id, sender_id: result.sender_id, receiver_id: result.receiver_id },
      columns: ['id', 'sender_id', 'receiver_id', 'status', 'source'],
    },
  ] : [],
  create_server: (args, result) => result?.server_id ? [
    { table: 'servers', eventType: 'INSERT', operation: 'rpc', values: { id: result.server_id }, columns: ['id', 'name'] },
    { table: 'server_members', eventType: 'INSERT', operation: 'rpc', values: { server_id: result.server_id, user_id: args._user_id }, columns: ['server_id', 'user_id'] },
    { table: 'conversations', eventType: 'INSERT', operation: 'rpc', values: { id: result.channel_id, server_id: result.server_id }, columns: ['id', 'server_id', 'kind'] },
    { table: 'conversation_members', eventType: 'INSERT', operation: 'rpc', values: { conversation_id: result.channel_id }, columns: ['conversation_id'] },
  ] : [],
  join_server_by_code: (args, result) => result?.server_id && !result.already_member ? [
    { table: 'server_members', eventType: 'INSERT', operation: 'rpc', values: { server_id: result.server_id, user_id: args._user_id }, columns: ['server_id', 'user_id'] },
  ] : [],
  join_public_server: (args, result) => result?.server_id && !result.already_member ? [
    { table: 'server_members', eventType: 'INSERT', operation: 'rpc', values: { server_id: result.server_id, user_id: args._user_id }, columns: ['server_id', 'user_id'] },
  ] : [],
  leave_server: (args) => [
    { table: 'server_members', eventType: 'DELETE', operation: 'rpc', values: { server_id: args._server_id, user_id: args._user_id }, columns: ['server_id', 'user_id'] },
  ],
  kick_server_member: (args) => [
    { table: 'server_members', eventType: 'DELETE', operation: 'rpc', values: { server_id: args._server_id, user_id: args._user_id }, columns: ['server_id', 'user_id'] },
  ],
  delete_server: (args) => [
    { table: 'servers', eventType: 'DELETE', operation: 'rpc', values: { id: args._server_id }, columns: ['id'] },
  ],
  update_server: (args) => [
    { table: 'servers', eventType: 'UPDATE', operation: 'rpc', values: { id: args._server_id }, columns: ['name', 'icon_url', 'banner_url', 'banner_gradient', 'description', 'is_public'] },
  ],
  create_channel: (args, result) => result ? [
    { table: 'conversations', eventType: 'INSERT', operation: 'rpc', values: { id: result, server_id: args._server_id }, columns: ['id', 'server_id', 'kind', 'name'] },
    { table: 'conversation_members', eventType: 'INSERT', operation: 'rpc', values: { conversation_id: result }, columns: ['conversation_id'] },
  ] : [],
  update_channel: (args) => [
    { table: 'conversations', eventType: 'UPDATE', operation: 'rpc', values: { id: args._channel_id }, columns: ['name', 'topic', 'category_id', 'position'] },
  ],
  delete_channel: (args) => [
    { table: 'conversations', eventType: 'DELETE', operation: 'rpc', values: { id: args._channel_id }, columns: ['id'] },
  ],
  create_category: (args, result) => result ? [
    { table: 'server_categories', eventType: 'INSERT', operation: 'rpc', values: { id: result, server_id: args._server_id }, columns: ['id', 'server_id', 'name'] },
  ] : [],
  update_category: (args) => [
    { table: 'server_categories', eventType: 'UPDATE', operation: 'rpc', values: { id: args._category_id }, columns: ['name', 'position'] },
  ],
  delete_category: (args) => [
    { table: 'server_categories', eventType: 'DELETE', operation: 'rpc', values: { id: args._category_id }, columns: ['id'] },
  ],
  create_server_invite: (args, result) => result?.id ? [
    { table: 'server_invites', eventType: 'INSERT', operation: 'rpc', values: { id: result.id, server_id: args._server_id }, columns: ['id', 'server_id', 'code'] },
  ] : [],
  revoke_server_invite: (args) => [
    { table: 'server_invites', eventType: 'DELETE', operation: 'rpc', values: { id: args._invite_id }, columns: ['id'] },
  ],
  create_server_role: (args, result) => result ? [
    { table: 'server_roles', eventType: 'INSERT', operation: 'rpc', values: { id: result, server_id: args._server_id }, columns: ['id', 'server_id', 'name', 'color', 'icon_url'] },
  ] : [],
  update_server_role: (args) => [
    { table: 'server_roles', eventType: 'UPDATE', operation: 'rpc', values: { id: args._role_id }, columns: ['name', 'color', 'icon_url', 'permissions', 'position', 'hoist', 'mentionable'] },
  ],
  delete_server_role: (args) => [
    { table: 'server_roles', eventType: 'DELETE', operation: 'rpc', values: { id: args._role_id }, columns: ['id'] },
  ],
  reorder_server_roles: (args) => [
    { table: 'server_roles', eventType: 'UPDATE', operation: 'rpc', values: { server_id: args._server_id }, columns: ['position'] },
  ],
  reorder_server_layout: (args) => [
    { table: 'conversations', eventType: 'UPDATE', operation: 'rpc', values: { server_id: args._server_id }, columns: ['category_id', 'position'] },
    { table: 'server_categories', eventType: 'UPDATE', operation: 'rpc', values: { server_id: args._server_id }, columns: ['position'] },
  ],
  set_server_member_roles: (args) => [
    { table: 'server_member_roles', eventType: '*', operation: 'rpc', values: { server_id: args._server_id, user_id: args._user_id }, columns: ['server_id', 'user_id', 'role_id'] },
  ],
  create_thread: (args, result) => result?.thread_id ? [
    { table: 'conversations', eventType: 'INSERT', operation: 'rpc', values: { id: result.thread_id }, columns: ['id', 'kind', 'server_id'] },
    { table: 'conversation_members', eventType: 'INSERT', operation: 'rpc', values: { conversation_id: result.thread_id }, columns: ['conversation_id'] },
    { table: 'messages', eventType: 'UPDATE', operation: 'rpc', values: { id: args._message_id }, columns: ['thread_conversation_id'] },
  ] : [],
  reorder_my_servers: (args) => [
    { table: 'server_members', eventType: 'UPDATE', operation: 'rpc', values: { user_id: args._user_id }, columns: ['position'] },
  ],
  set_channel_overwrite: (args) => [
    { table: 'channel_overwrites', eventType: 'UPDATE', operation: 'rpc', values: { conversation_id: args._channel_id }, columns: ['allow', 'deny'] },
  ],
  delete_channel_overwrite: (args, result) => result?.conversation_id ? [
    { table: 'channel_overwrites', eventType: 'DELETE', operation: 'rpc', values: { conversation_id: result.conversation_id, id: args._overwrite_id }, columns: ['allow', 'deny'] },
  ] : [],
  set_category_overwrite: (args) => [
    { table: 'server_category_overwrites', eventType: 'UPDATE', operation: 'rpc', values: { category_id: args._category_id }, columns: ['allow', 'deny'] },
  ],
  delete_category_overwrite: (args, result) => result?.category_id ? [
    { table: 'server_category_overwrites', eventType: 'DELETE', operation: 'rpc', values: { category_id: result.category_id, id: args._overwrite_id }, columns: ['allow', 'deny'] },
  ] : [],
  set_server_member_nickname: (args) => [
    { table: 'server_members', eventType: 'UPDATE', operation: 'rpc', values: { server_id: args._server_id, user_id: args._user_id }, columns: ['nickname'] },
  ],
  transfer_server_ownership: (args) => [
    { table: 'servers', eventType: 'UPDATE', operation: 'rpc', values: { id: args._server_id }, columns: ['owner_id'] },
  ],
  admin_set_server_verified: (args) => [
    { table: 'servers', eventType: 'UPDATE', operation: 'rpc', values: { id: args._server_id }, columns: ['is_verified'] },
  ],
  unban_server_member: (args) => [
    { table: 'server_members', eventType: 'UPDATE', operation: 'rpc', values: { server_id: args._server_id, user_id: args._user_id }, columns: ['nickname'] },
  ],
  create_server_emoji: (args) => [
    { table: 'server_emojis', eventType: 'INSERT', operation: 'rpc', values: { server_id: args._server_id }, columns: ['name', 'url'] },
  ],
  delete_server_emoji: (args) => [
    { table: 'server_emojis', eventType: 'DELETE', operation: 'rpc', values: { id: args._emoji_id }, columns: ['name'] },
  ],
  create_server_sticker: (args) => [
    { table: 'server_stickers', eventType: 'INSERT', operation: 'rpc', values: { server_id: args._server_id }, columns: ['name', 'url'] },
  ],
  delete_server_sticker: (args) => [
    { table: 'server_stickers', eventType: 'DELETE', operation: 'rpc', values: { id: args._sticker_id }, columns: ['name'] },
  ],
  delete_server_message: (args, result) => result?.conversation_id ? [
    { table: 'messages', eventType: 'DELETE', operation: 'rpc', values: { id: args._message_id, conversation_id: result.conversation_id, sender_id: result.sender_id }, columns: ['id'] },
  ] : [],
  set_message_pinned: (args, result) => result?.conversation_id ? [
    { table: 'messages', eventType: 'UPDATE', operation: 'rpc', values: { id: args._message_id, conversation_id: result.conversation_id }, columns: ['is_pinned', 'pinned_at', 'pinned_by'] },
  ] : [],
  finalize_poll: (args) => [{ table: 'polls', eventType: 'UPDATE', operation: 'rpc', values: { id: args._poll_id }, columns: ['closed_at'] }],
  create_poll: (args, result) => {
    if (!result?.poll_id || !result?.message) return [];
    const { message } = result;
    const table = message.table === 'messages' || message.table === 'announcement_messages' ? message.table : 'global_messages';
    return [
      { table: 'polls', eventType: 'INSERT', operation: 'rpc', values: { id: result.poll_id }, columns: ['id', 'channel', 'conversation_id', 'created_by'] },
      { table: 'poll_options', eventType: 'INSERT', operation: 'rpc', values: { poll_id: result.poll_id }, columns: ['poll_id', 'position'] },
      {
        table,
        eventType: 'INSERT',
        operation: 'rpc',
        values: { id: message.id, conversation_id: message.conversation_id, sender_id: message.sender_id },
        columns: ['id', 'conversation_id', 'sender_id', 'content', 'created_at'],
        data: message,
      },
    ];
  },
};

export function changesFromRpc(name, args, result) {
  const createChanges = RPC_CHANGES[name];
  return createChanges ? createChanges(args || {}, result) : [];
}
