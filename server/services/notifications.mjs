import { randomUUID, createSign } from 'node:crypto';
import { pool } from '../core/db.mjs';
import { enqueueJob } from './queues.mjs';
import { computeChannelPermissions, hasPerm, PERMISSIONS } from '../api/rpc/permissions.mjs';

const templates = {
  dm: { title: 'New message from {user}', body: '{message}' },
  global: { title: '{user} in Global Chat', body: '{message}' },
  announcement: { title: 'Announcement from {user}', body: '{message}' },
};

function render(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_match, key) => vars[key] ?? '');
}

function flagOff(value) {
  return value === false || value === 0 || value === '0';
}

// Push-only notifications: the in-app inbox (user_notifications rows + the
// rail bell) was removed, so these helpers now only fan out FCM pushes to
// native devices. The table still exists for legacy rows/clients.
async function actorDisplayName(actorId) {
  if (!actorId) return 'Someone';
  try {
    const [rows] = await pool.execute('SELECT username, display_name FROM profiles WHERE id = ? LIMIT 1', [actorId]);
    return rows[0]?.display_name || rows[0]?.username || 'Someone';
  } catch { return 'Someone'; }
}

async function recipientBlockedOrIgnoredActor(userId, actorId) {
  if (!actorId) return false;
  try {
    const [rows] = await pool.execute(
      'SELECT 1 FROM blocked_users WHERE blocker_id = ? AND blocked_id = ? UNION SELECT 1 FROM ignored_users WHERE ignorer_id = ? AND ignored_id = ? LIMIT 1',
      [userId, actorId, userId, actorId],
    );
    return rows.length > 0;
  } catch { return false; }
}

// Push a notification to the user's native devices (unless blocked/ignored
// or the social pref is off). Returns nothing when suppressed.
export async function createUserNotification({ userId, actorId = null, type, title, body, conversationId = null, serverId = null, channelId = null, friendRequestId = null, messageId = null, push = true, bypassDnd = false, data = {} }) {
  if (!userId || !type || (actorId && actorId === userId)) return null;
  if (actorId && await recipientBlockedOrIgnoredActor(userId, actorId)) return null;
  let statusMode = null;
  try {
    const [rows] = await pool.execute('SELECT status_mode FROM profiles WHERE id = ? LIMIT 1', [userId]);
    statusMode = rows[0]?.status_mode || null;
  } catch { void 0; }
  try {
    const [prefs] = await pool.execute('SELECT friend_request_notifications, message_request_notifications FROM notification_preferences WHERE user_id = ? LIMIT 1', [userId]);
    const pref = prefs[0];
    if (pref) {
      if (type.startsWith('friend_') && flagOff(pref.friend_request_notifications)) return null;
      if (type.startsWith('message_request') && flagOff(pref.message_request_notifications)) return null;
    }
  } catch { void 0; }
  if (!push || (!bypassDnd && statusMode === 'do_not_disturb')) return null;
  try {
    const [tokenRows] = await pool.execute('SELECT token FROM native_push_tokens WHERE user_id = ? AND enabled = TRUE', [userId]);
    const tokens = tokenRows.map((r) => r.token).filter(Boolean);
    if (tokens.length) {
      const job = { tokens, title: String(title || '').slice(0, 255), message: String(body || ''), data: { type, notification_id: '', conversation_id: conversationId || '', server_id: serverId || '', channel_id: channelId || '', friend_request_id: friendRequestId || '', sender_id: actorId || '', ...data } };
      await enqueueJob('notifications.deliver', job, {
        idempotencyKey: `veyra-notify-${randomUUID()}`,
        fallback: () => deliverFcmJob(job),
      });
    }
  } catch { void 0; }
  return null;
}

export async function notifyFriendRequestReceived(row) {
  if (!row?.receiver_id || !row?.sender_id) return;
  if (row.status && row.status !== 'pending') return;
  const name = await actorDisplayName(row.sender_id);
  await createUserNotification({
    userId: row.receiver_id,
    actorId: row.sender_id,
    type: 'friend_request',
    title: 'New friend request',
    body: `${name} sent you a friend request.`,
    friendRequestId: row.id || null,
  });
}

export async function notifyFriendRequestAccepted(senderId, receiverId, friendRequestId = null) {
  if (!senderId || !receiverId) return;
  const name = await actorDisplayName(receiverId);
  await createUserNotification({
    userId: senderId,
    actorId: receiverId,
    type: 'friend_accepted',
    title: 'Friend request accepted',
    body: `${name} accepted your friend request.`,
    friendRequestId,
  });
}

export async function notifyMessageRequestReceived(conversationId, senderId, recipientId) {
  if (!conversationId || !senderId || !recipientId) return;
  const name = await actorDisplayName(senderId);
  await createUserNotification({
    userId: recipientId,
    actorId: senderId,
    type: 'message_request',
    title: 'New message request',
    body: `${name} wants to message you.`,
    conversationId,
  });
}

export async function notifyMessageRequestAccepted(conversationId, acceptorId, requesterId) {
  if (!conversationId || !acceptorId || !requesterId) return;
  const name = await actorDisplayName(acceptorId);
  await createUserNotification({
    userId: requesterId,
    actorId: acceptorId,
    type: 'message_request_accepted',
    title: 'Message request accepted',
    body: `${name} accepted your message request.`,
    conversationId,
  });
}

// Queue-worker entry point (POST /api/queues/deliver): fan a stored job out
// to FCM for every device token in the payload.
export async function deliverFcmJob({ tokens, title, message, data }) {
  if (!Array.isArray(tokens) || !tokens.length) return false;
  let sent = false;
  for (const token of tokens) {
    if (await sendFcmNotification(token, title, message, data || {})) sent = true;
  }
  return sent;
}

const b64url = (value) => Buffer.from(value).toString('base64url');
let fcmConfig;
let fcmAccessToken;
let fcmAccessTokenExpiry = 0;

function fcmServiceAccount() {
  if (fcmConfig !== undefined) return fcmConfig;
  try {
    const raw = String(process.env.FCM_SERVICE_ACCOUNT_JSON || '').trim();
    if (!raw) { fcmConfig = null; return null; }
    const parsed = JSON.parse(raw);
    fcmConfig = {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: String(parsed.private_key || '').replace(/\\n/g, '\n'),
    };
    if (!fcmConfig.projectId || !fcmConfig.clientEmail || !fcmConfig.privateKey) fcmConfig = null;
  } catch {
    fcmConfig = null;
  }
  return fcmConfig;
}

async function getFcmAccessToken() {
  if (fcmAccessToken && Date.now() < fcmAccessTokenExpiry) return fcmAccessToken;
  const account = fcmServiceAccount();
  if (!account) return null;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: account.clientEmail,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }))}`;
  const jwt = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(account.privateKey, 'base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}`,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(`FCM auth failed: ${data.error || response.status}`);
  fcmAccessToken = data.access_token;
  fcmAccessTokenExpiry = Date.now() + Math.max(60, (Number(data.expires_in) || 3600) - 120) * 1000;
  return fcmAccessToken;
}

async function postFcmMessage(token, message) {
  const account = fcmServiceAccount();
  if (!account || !token) return false;
  try {
    const accessToken = await getFcmAccessToken();
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.projectId}/messages:send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ message: { token, ...message } }),
    });
    if (response.ok) return true;
    const errorBody = await response.json().catch(() => ({}));
    const code = errorBody?.error?.details?.[0]?.errorCode || '';
    if (response.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') {
      await pool.execute('UPDATE native_push_tokens SET enabled = FALSE WHERE token = ?', [token]);
    }
    console.warn('FCM send failed:', response.status, code || errorBody?.error?.message || 'unknown');
    return false;
  } catch (error) {
    console.warn('FCM send error:', error instanceof Error ? error.message : error);
    return false;
  }
}

function fcmDataMap(data = {}) {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, String(value ?? '')]));
}

async function sendFcmNotification(token, title, body, data = {}, android = {}) {
  return postFcmMessage(token, {
    notification: { title, body },
    data: fcmDataMap(data),
    android: { priority: 'HIGH', ...android },
  });
}

// Data-only FCM for native call signaling: no `notification` block so Android
// never renders a plain notification — the app's own FirebaseMessagingService
// builds the incoming-call UI. High priority + short TTL so stale rings die.
export async function sendFcmDataMessage(token, data = {}, android = {}) {
  return postFcmMessage(token, {
    data: fcmDataMap(data),
    android: { priority: 'HIGH', ...android },
  });
}

export async function sendCallRingToUsers(tokens, data) {
  const list = Array.isArray(tokens) ? tokens : [tokens];
  const results = await Promise.all(list.filter(Boolean).map((token) =>
    sendFcmDataMessage(token, data, {
      ttl: '45s',
      collapseKey: `veyra-call-${data.call_id || 'ring'}`,
    })));
  return results.some(Boolean);
}

// Call-state updates (answered/declined/cancelled/missed/ended) — tells native
// code to stop ringing and clears the incoming-call notification on devices
// that never opened the app.
export async function sendCallUpdateToUsers(userIds, data) {
  const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean))];
  if (!ids.length) return false;
  const placeholders = ids.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT token FROM native_push_tokens WHERE user_id IN (${placeholders}) AND enabled = TRUE`,
    ids,
  );
  const tokens = rows.map((r) => r.token).filter(Boolean);
  const results = await Promise.all(tokens.map((token) =>
    sendFcmDataMessage(token, { type: 'veyra_call_update', ...data }, {
      ttl: '30s',
      // Same collapse key as the ring: if the ring is still queued on FCM
      // (device offline/slow), this terminal update replaces it instead of
      // being delivered after it and resurrecting a stale ring.
      ...(data.call_id ? { collapseKey: `veyra-call-${data.call_id}` } : {}),
    })));
  return results.some(Boolean);
}

export async function sendTestNotification(userId) {
  const [rows] = await pool.execute('SELECT token FROM native_push_tokens WHERE user_id = ? AND enabled = TRUE', [userId]);
  if (!rows.length) {
    return { ok: false, error: 'No registered devices yet — open the Android app and allow notifications first.' };
  }
  let sent = false;
  for (const row of rows) {
    if (await sendFcmNotification(row.token, 'Test notification', 'If you can see this, push notifications are set up correctly!', { channel: 'test' })) {
      sent = true;
    }
  }
  return { ok: sent, error: sent ? null : 'Push delivery failed — check your device connection and try again.' };
}

const DEFAULT_PREF = {
  dm_mode: 'every',
  dm_custom_enabled: false,
  dm_title_template: templates.dm.title,
  dm_body_template: templates.dm.body,
  global_mode: 'off',
  global_custom_enabled: false,
  global_title_template: templates.global.title,
  global_body_template: templates.global.body,
  announcement_mode: 'every',
  announcement_custom_enabled: false,
  announcement_title_template: templates.announcement.title,
  announcement_body_template: templates.announcement.body,
  digest_cooldown_minutes: 15,
  friend_request_notifications: true,
  message_request_notifications: true,
};

function mentionsUser(content, username, roleIds) {
  if (!content) return false;
  if (username) {
    const escaped = String(username).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|\\s)@${escaped}(?=$|[^A-Za-z0-9_])`, 'i').test(content)) return true;
  }
  if (roleIds && roleIds.size > 0) {
    for (const m of String(content).matchAll(/<@&([0-9a-fA-F-]{36})>/g)) {
      if (roleIds.has(m[1])) return true;
    }
  }
  return false;
}

const MEDIA_PREVIEW_LABELS = {
  image: ['an image', 'images'],
  video: ['a video', 'videos'],
  voice: ['a voice message', 'voice messages'],
  music: ['a music file', 'music files'],
  file: ['a file', 'files'],
  sticker: ['a sticker', 'stickers'],
};

function mediaPreviewKind(ref) {
  if (typeof ref !== 'string' || !ref.trim()) return null;
  if (ref.startsWith('video:')) return 'video';
  if (ref.startsWith('audio:')) return 'voice';
  if (ref.startsWith('music:')) return 'music';
  if (ref.startsWith('file:')) return 'file';
  if (ref.startsWith('sticker:')) return 'sticker';
  if (ref.startsWith('expired:')) return 'file';
  // Plain URLs are images — GIFs included.
  return 'image';
}

/**
 * Push-body text for a message row: the text content when present, a
 * "Sent a poll" line for poll markers, otherwise a media-aware summary
 * ("Sent an image", "Sent a video", "Sent a voice message", …) derived
 * from the typed media references in `image_url`.
 */
export function messageNotificationPreview(row) {
  const content = typeof row?.content === 'string' ? row.content.trim() : '';
  if (/^\[\[poll:[^\]]+\]\]/.test(content)) return 'Sent a poll';
  if (content) return content;
  let refs = [];
  const raw = row?.image_url;
  if (Array.isArray(raw)) {
    refs = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      refs = Array.isArray(parsed) ? parsed : [raw];
    } catch {
      refs = [raw];
    }
  }
  const kinds = refs.map(mediaPreviewKind).filter(Boolean);
  if (!kinds.length) return '(no text)';
  if (kinds.length === 1) return `Sent ${MEDIA_PREVIEW_LABELS[kinds[0]][0]}`;
  if (kinds.every((k) => k === kinds[0])) return `Sent ${kinds.length} ${MEDIA_PREVIEW_LABELS[kinds[0]][1]}`;
  return `Sent ${kinds.length} attachments`;
}

export async function notifyNewMessage(table, row) {
  const channel = table === 'messages' ? 'dm' : table === 'global_messages' ? 'global' : table === 'announcement_messages' ? 'announcement' : null;
  if (!channel || !row?.sender_id) return;
  let isChannelConv = false;
  let isServerConv = false;
  let convServerId = null;
  if (channel === 'dm' && row.conversation_id) {
    const [kindRows] = await pool.execute("SELECT kind, server_id FROM conversations WHERE id = ? LIMIT 1", [row.conversation_id]);
    isChannelConv = kindRows[0]?.kind === 'channel';
    isServerConv = Boolean(kindRows[0]?.server_id);
    convServerId = kindRows[0]?.server_id || null;
  }
  const content = typeof row.content === 'string' ? row.content : '';
  const preview = messageNotificationPreview(row);
  const [senderRows] = await pool.execute('SELECT username, display_name FROM profiles WHERE id = ? LIMIT 1', [row.sender_id]);
  const sender = senderRows[0]?.display_name || senderRows[0]?.username || 'Someone';
  const [recipients] = channel === 'dm'
    ? await pool.execute('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ? AND muted = FALSE', [row.conversation_id, row.sender_id])
    : channel === 'global'
      ? await pool.execute('SELECT id AS user_id FROM profiles WHERE id <> ? AND global_muted = FALSE', [row.sender_id])
      : await pool.execute('SELECT id AS user_id FROM profiles WHERE id <> ?', [row.sender_id]);
  const ids = [...new Set(recipients.map((r) => r.user_id))];
  if (!ids.length) return;
  // People who blocked or ignored the sender never get notified about them.
  try {
    const [mutedRows] = await pool.execute(
      'SELECT blocker_id AS user_id FROM blocked_users WHERE blocked_id = ? UNION SELECT ignorer_id AS user_id FROM ignored_users WHERE ignored_id = ?',
      [row.sender_id, row.sender_id],
    );
    if (mutedRows.length) {
      const muted = new Set(mutedRows.map((r) => r.user_id));
      const filtered = ids.filter((id) => !muted.has(id));
      ids.length = 0;
      ids.push(...filtered);
      if (!ids.length) return;
    }
  } catch { void 0; }
  const placeholders = ids.map(() => '?').join(',');
  const [prefs] = await pool.execute(`SELECT * FROM notification_preferences WHERE user_id IN (${placeholders})`, ids);
  const [profiles] = await pool.execute(`SELECT id, username FROM profiles WHERE id IN (${placeholders})`, ids);
  const statusModeById = new Map();
  try {
    const [modes] = await pool.execute(`SELECT id, status_mode FROM profiles WHERE id IN (${placeholders})`, ids);
    for (const row of modes) statusModeById.set(row.id, row.status_mode);
  } catch {  }
  const usernameById = new Map(profiles.map((p) => [p.id, p.username]));
  const [tokenRows] = await pool.execute(`SELECT user_id, token FROM native_push_tokens WHERE user_id IN (${placeholders}) AND enabled = TRUE`, ids);
  const tokensByUser = new Map();
  for (const row of tokenRows) {
    if (!tokensByUser.has(row.user_id)) tokensByUser.set(row.user_id, []);
    tokensByUser.get(row.user_id).push(row.token);
  }
  const prefByUser = new Map(prefs.map((pref) => [pref.user_id, pref]));
  const fcmData = {
    channel,
    conversation_id: row.conversation_id || '',
    sender_id: row.sender_id,
  };
  const channelKey = channel === 'dm' ? `dm:${row.conversation_id}` : channel;
  const mentionAllText = /(^|\s)@(everyone|here)(?=$|[^A-Za-z0-9_])/i.test(content);
  let mentionAll = false;
  if (mentionAllText && isServerConv && row.conversation_id) {
    try {
      const bits = await computeChannelPermissions(row.sender_id, row.conversation_id);
      mentionAll = hasPerm(bits, PERMISSIONS.MENTION_EVERYONE);
    } catch { mentionAll = false; }
  } else if (mentionAllText && channel !== 'dm') {
    const [roleRows] = await pool.execute(
      "SELECT 1 FROM user_roles WHERE user_id = ? AND role IN ('admin','super_admin') LIMIT 1",
      [row.sender_id],
    );
    mentionAll = roleRows.length > 0;
  }

  const roleIdsByUser = new Map();
  if (isServerConv && /<@&[0-9a-fA-F-]{36}>/.test(content)) {
    try {
      const [roleRowsAll] = await pool.execute(
        `SELECT user_id, role_id FROM server_member_roles WHERE server_id = ? AND user_id IN (${placeholders})`,
        [convServerId, ...ids],
      );
      for (const r of roleRowsAll) {
        if (!roleIdsByUser.has(r.user_id)) roleIdsByUser.set(r.user_id, new Set());
        roleIdsByUser.get(r.user_id).add(r.role_id);
      }
    } catch { void 0; }
  }
  let serverDefaultNotifications = 0;
  if (isServerConv && convServerId) {
    try {
      const [serverRows] = await pool.execute('SELECT default_message_notifications FROM servers WHERE id = ? LIMIT 1', [convServerId]);
      serverDefaultNotifications = Number(serverRows[0]?.default_message_notifications || 0);
    } catch { void 0; }
  }

  for (const userId of ids) {
    const pref = { ...DEFAULT_PREF, ...(prefByUser.get(userId) || {}) };
    let mode = prefByUser.has(userId)
      ? (pref[`${channel}_mode`] || 'off')
      : (isServerConv && serverDefaultNotifications === 1 ? 'mentions' : 'every');
    if (mode === 'off') continue;
    const mentioned = (channel !== 'dm' || isChannelConv || isServerConv) && (mentionAll || mentionsUser(content, usernameById.get(userId), roleIdsByUser.get(userId)));
    if (isChannelConv && !mentioned) continue;
    if (statusModeById.get(userId) === 'do_not_disturb' && !mentioned) continue;
    if (mode === 'mentions' && !mentioned && channel !== 'dm') continue;
    if (mentioned || mode === 'mentions') mode = 'every';
    let title;
    let message;
    if (mode === 'digest' && !mentioned) {
      const cooldownSec = Math.max(1, Math.round(Number(pref.digest_cooldown_minutes || 10) * 60));
      const [updated] = await pool.execute(
        `UPDATE notification_digest_state SET last_notified_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND channel_key = ? AND last_notified_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${cooldownSec} SECOND)`,
        [userId, channelKey],
      );
      let claimed = updated.affectedRows > 0;
      if (!claimed) {
        const [inserted] = await pool.execute(
          'INSERT IGNORE INTO notification_digest_state (user_id, channel_key, last_notified_at) VALUES (?, ?, UTC_TIMESTAMP(3))',
          [userId, channelKey],
        );
        claimed = inserted.affectedRows > 0;
      }
      if (!claimed) continue;
      title = channel === 'dm' ? 'New messages' : channel === 'global' ? 'New global chat messages' : 'New announcements';
      message = channel === 'dm' ? 'You have new direct messages.' : channel === 'global' ? "There's new activity in Global Chat." : 'There are new announcements.';
    } else {
      const custom = !!pref[`${channel}_custom_enabled`];
      const titleTemplate = custom ? pref[`${channel}_title_template`] : templates[channel].title;
      const bodyTemplate = custom ? pref[`${channel}_body_template`] : templates[channel].body;
      title = render(titleTemplate, { user: sender, sender, username: sender, message: preview, content: preview });
      message = render(bodyTemplate, { user: sender, sender, username: sender, message: preview, content: preview });
    }
    const notifType = mentioned ? 'mention' : channel === 'announcement' ? 'announcement' : 'message';
    const notificationId = null;
    const tokens = tokensByUser.get(userId) || [];
    if (!tokens.length) continue;
    const job = {
      tokens,
      title,
      message,
      data: {
        ...fcmData,
        type: notifType,
        notification_id: notificationId || '',
        server_id: convServerId || '',
        channel_id: channel === 'dm' ? row.conversation_id || '' : '',
      },
    };
    await enqueueJob('notifications.deliver', job, {
      idempotencyKey: `veyra-notify-${randomUUID()}`,
      fallback: () => deliverFcmJob(job),
    });
  }
}
