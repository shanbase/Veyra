import { pool } from '../../core/db.mjs';
import { isAdmin, isSuperAdmin } from './policies.mjs';
import { computeChannelPermissions, hasPerm, isTimedOut, PERMISSIONS } from '../rpc/permissions.mjs';

export const MESSAGE_TABLES = new Set(['messages', 'global_messages', 'announcement_messages']);

const MAX_MESSAGE_CONTENT = 8000;
const MAX_MESSAGE_MEDIA_META = 65535;

export function messagePayloadAllowed(row) {
  if (typeof row.content === 'string' && row.content.length > MAX_MESSAGE_CONTENT) return false;
  if (typeof row.image_url === 'string' && row.image_url.length > MAX_MESSAGE_MEDIA_META) return false;
  if (typeof row.image_url === 'string' && !messageImageUrlAllowed(row.image_url)) return false;
  return true;
}

export async function validateStickerRefs(userId, imageUrl) {
  if (typeof imageUrl !== 'string' || !imageUrl.includes('sticker:')) return;
  let items;
  try {
    const parsed = JSON.parse(imageUrl);
    items = Array.isArray(parsed) ? parsed : [imageUrl];
  } catch {
    items = [imageUrl];
  }
  const refs = items.filter((it) => typeof it === 'string' && it.startsWith('sticker:'));
  if (!refs.length) return;
  for (const item of refs) {
    let meta;
    try {
      meta = decodeMediaMetaJson(item, 8);
    } catch {
      throw new Error('Invalid sticker attachment.');
    }
    const serverId = meta?.server_id;
    const url = meta?.url;
    if (typeof serverId !== 'string' || !serverId || typeof url !== 'string' || !url) {
      throw new Error('Invalid sticker attachment.');
    }
    const [mem] = await pool.execute(
      'SELECT 1 FROM server_members WHERE server_id = ? AND user_id = ? LIMIT 1',
      [serverId, userId],
    );
    if (!mem.length) throw new Error('You can only send stickers from servers you belong to.');
    const [rows] = await pool.execute(
      'SELECT 1 FROM server_stickers WHERE server_id = ? AND url = ? LIMIT 1',
      [serverId, url],
    );
    if (!rows.length) throw new Error('Sticker not found in this server.');
  }
}

function storedMediaUrlSafe(url) {
  if (typeof url !== 'string' || !url) return false;
  if (url.startsWith('/')) return true;
  try {
    const protocol = new URL(url).protocol;
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

function decodeMediaMetaJson(item, prefixLength) {
  const b64 = item.slice(prefixLength).replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  return JSON.parse(Buffer.from(b64 + pad, 'base64').toString('utf8'));
}

function messageImageUrlAllowed(imageUrl) {
  let items;
  try {
    const parsed = JSON.parse(imageUrl);
    items = Array.isArray(parsed) ? parsed : [imageUrl];
  } catch {
    items = [imageUrl];
  }
  for (const item of items) {
    if (typeof item !== 'string') return false;
    if (item.startsWith('expired:')) continue;
    if (item.startsWith('file:') || item.startsWith('music:') || item.startsWith('sticker:')) {
      const prefixLength = item.startsWith('file:') ? 5 : item.startsWith('music:') ? 6 : 8;
      let meta;
      try {
        meta = decodeMediaMetaJson(item, prefixLength);
      } catch {
        return false;
      }
      if (!meta || typeof meta.url !== 'string' || !storedMediaUrlSafe(meta.url)) return false;
      continue;
    }
    const raw = item.startsWith('audio:') || item.startsWith('video:') ? item.slice(item.indexOf(':') + 1) : item;
    if (!storedMediaUrlSafe(raw)) return false;
  }
  return true;
}

const PROFILE_STATUS_MODES = new Set(['online', 'idle', 'do_not_disturb']);
const PROFILE_BANNER_MEDIA_KINDS = new Set(['image', 'video']);
const MAX_BANNER_MEDIA_DURATION_MS = 10_000;
const PROFILE_LAYOUT_SECTIONS = new Set(['bio', 'banner', 'links', 'interests', 'languages', 'song', 'custom_status', 'badges']);
const MAX_PROFILE_INTERESTS = 10;
const MAX_PROFILE_INTEREST_LENGTH = 32;
const MAX_PROFILE_LANGUAGES = 10;
const MAX_PROFILE_LANGUAGE_LABEL = 40;
const MAX_PROFILE_LANGUAGE_CODE = 8;
const MAX_PROFILE_SONG_URL = 2048;
const MAX_PROFILE_LINKS = 10;
const FRIEND_REQUEST_SOURCES = new Set(['search', 'qr', 'link']);

function parseJsonField(value, label) {
  if (value == null) return null;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { throw new Error(`Invalid ${label}.`); }
  }
  return value;
}

function isHttpsUrl(value, maxLength = MAX_PROFILE_SONG_URL) {
  return typeof value === 'string' && value.length <= maxLength && /^https:\/\//i.test(value);
}

export function sanitizeProfileFields(row) {
  if ('status_mode' in row) {
    if (!PROFILE_STATUS_MODES.has(row.status_mode)) throw new Error('Invalid status mode.');
  }
  if ('banner_media_kind' in row) {
    if (!PROFILE_BANNER_MEDIA_KINDS.has(row.banner_media_kind)) throw new Error('Invalid banner media kind.');
  }
  if ('banner_media_duration_ms' in row) {
    const duration = row.banner_media_duration_ms;
    if (duration != null) {
      const parsed = Number(duration);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_BANNER_MEDIA_DURATION_MS) {
        throw new Error('Invalid banner media duration.');
      }
      row.banner_media_duration_ms = parsed;
    }
  }
  if ('interests' in row) {
    const value = parseJsonField(row.interests, 'interests');
    if (value == null) { row.interests = null; }
    else {
      if (!Array.isArray(value)) throw new Error('Interests must be a list.');
      const tags = [...new Set(value.map((entry) => String(entry ?? '').trim().toLowerCase()).filter(Boolean))];
      if (tags.length > MAX_PROFILE_INTERESTS || tags.some((tag) => tag.length > MAX_PROFILE_INTEREST_LENGTH)) {
        throw new Error('Too many or invalid interests.');
      }
      row.interests = JSON.stringify(tags);
    }
  }
  if ('languages_spoken' in row) {
    const value = parseJsonField(row.languages_spoken, 'languages');
    if (value == null) { row.languages_spoken = null; }
    else {
      if (!Array.isArray(value)) throw new Error('Languages must be a list.');
      const languages = value.map((entry) => {
        if (typeof entry === 'string') {
          const label = entry.trim();
          if (!label || label.length > MAX_PROFILE_LANGUAGE_LABEL) throw new Error('Invalid language entry.');
          return { code: '', label };
        }
        const label = String(entry?.label ?? '').trim();
        const code = String(entry?.code ?? '').trim().toLowerCase();
        if (!label || label.length > MAX_PROFILE_LANGUAGE_LABEL || code.length > MAX_PROFILE_LANGUAGE_CODE || !/^[a-z0-9-]*$/.test(code)) {
          throw new Error('Invalid language entry.');
        }
        return { code, label };
      });
      if (languages.length > MAX_PROFILE_LANGUAGES) throw new Error('Too many languages.');
      row.languages_spoken = JSON.stringify(languages);
    }
  }
  if ('profile_song' in row) {
    const value = parseJsonField(row.profile_song, 'profile song');
    if (value == null) { row.profile_song = null; }
    else {
      if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid profile song.');
      const title = String(value.title ?? '').trim();
      const artist = String(value.artist ?? '').trim();
      const url = String(value.url ?? '').trim();
      const artworkUrl = value.artwork_url == null ? null : String(value.artwork_url).trim();
      if (!title || title.length > 200 || artist.length > 200 || !isHttpsUrl(url) || (artworkUrl && !isHttpsUrl(artworkUrl))) {
        throw new Error('Invalid profile song.');
      }
      row.profile_song = JSON.stringify({ title, artist, url, ...(artworkUrl ? { artwork_url: artworkUrl } : {}) });
    }
  }
  if ('profile_layout' in row) {
    const value = parseJsonField(row.profile_layout, 'profile layout');
    if (value == null) { row.profile_layout = null; }
    else {
      if (!Array.isArray(value)) throw new Error('Invalid profile layout.');
      const sections = [...new Set(value.map((entry) => String(entry)))];
      if (sections.length > PROFILE_LAYOUT_SECTIONS.size || sections.some((section) => !PROFILE_LAYOUT_SECTIONS.has(section))) {
        throw new Error('Invalid profile layout.');
      }
      row.profile_layout = JSON.stringify(sections);
    }
  }
  delete row.badges;
}

function isValidProfileLink(row) {
  const label = String(row.label ?? '').trim();
  const url = String(row.url ?? '').trim();
  const position = Number(row.position ?? 0);
  return label.length > 0 && label.length <= 80
    && url.length <= 2048 && /^https?:\/\//i.test(url)
    && Number.isInteger(position) && position >= 0 && position <= 1000;
}

export function validateProfileLinkPatch(patch) {
  if ('label' in patch) {
    const label = String(patch.label ?? '').trim();
    if (!label || label.length > 80) throw new Error('Invalid link label.');
    patch.label = label;
  }
  if ('url' in patch) {
    const url = String(patch.url ?? '').trim();
    if (!url || url.length > 2048 || !/^https?:\/\//i.test(url)) throw new Error('Links must be http(s) URLs.');
    patch.url = url;
  }
  if ('position' in patch) {
    const position = Number(patch.position);
    if (!Number.isInteger(position) || position < 0 || position > 1000) throw new Error('Invalid link position.');
    patch.position = position;
  }
}

export async function canInsert(table, row, userId, access) {
  const admin = await isAdmin(userId);
  if (table === 'user_notifications') return false;
  if (MESSAGE_TABLES.has(table) && !messagePayloadAllowed(row)) return false;
  if (table === 'admin_logs') return admin && row.admin_id === userId;
  if (table === 'profiles') return row.id === userId;
  if (table === 'user_roles') return await isSuperAdmin(userId) && ['user', 'admin', 'super_admin'].includes(row.role);
  if (table === 'message_reports') {
    return row.reporter_id === userId
      && ['messages', 'global_messages', 'announcement_messages'].includes(row.message_table)
      && typeof row.message_id === 'string' && row.message_id.length > 0 && row.message_id.length <= 64
      && (row.reason == null || String(row.reason).length <= 2000);
  }
  if (table === 'notification_preferences' || table === 'notification_digest_state' || table === 'native_push_tokens' || table === 'pinned_conversations') return row.user_id === userId;
  if (table === 'blocked_users') return row.blocker_id === userId && row.blocked_id !== userId;
  if (table === 'ignored_users') return row.ignorer_id === userId && row.ignored_id !== userId;
  if (table === 'friend_requests') {
    if (row.sender_id !== userId || row.receiver_id === userId || row.status !== 'pending') return false;
    if (row.source != null && !FRIEND_REQUEST_SOURCES.has(row.source)) return false;
    const [recipient] = await pool.execute('SELECT allow_friend_requests FROM profiles WHERE id = ? LIMIT 1', [row.receiver_id]);
    if (!recipient[0]?.allow_friend_requests) return false;
    const [blocked] = await pool.execute('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [userId, row.receiver_id, row.receiver_id, userId]);
    return blocked.length === 0;
  }
  if (table === 'messages') {
    if (row.sender_id !== userId) return false;
    const [members] = await pool.execute(
      'SELECT c.is_group, c.server_id, c.kind, c.rate_limit_per_user FROM conversation_members cm JOIN conversations c ON c.id = cm.conversation_id WHERE cm.conversation_id = ? AND cm.user_id = ? LIMIT 1',
      [row.conversation_id, userId],
    );
    if (!members.length) return false;
    if (members[0].server_id) {
      if (await isTimedOut(userId, members[0].server_id)) return false;
      const bits = await computeChannelPermissions(userId, row.conversation_id);
      if (!hasPerm(bits, PERMISSIONS.VIEW_CHANNEL) || !hasPerm(bits, PERMISSIONS.SEND_MESSAGES)) return false;
      if (members[0].kind === 'thread' && !hasPerm(bits, PERMISSIONS.SEND_MESSAGES_IN_THREADS)) return false;
      if (row.image_url && !String(row.image_url).startsWith('expired:') && !hasPerm(bits, PERMISSIONS.ATTACH_FILES)) return false;
      if (typeof row.content === 'string' && /(^|\s)@(everyone|here)(?=$|[^A-Za-z0-9_])/i.test(row.content) && !hasPerm(bits, PERMISSIONS.MENTION_EVERYONE)) return false;
      if (typeof row.content === 'string' && /<@&[0-9a-fA-F-]{36}>/.test(row.content) && !hasPerm(bits, PERMISSIONS.MENTION_EVERYONE)) {
        const roleTokens = [...row.content.matchAll(/<@&([0-9a-fA-F-]{36})>/g)].map((m) => m[1]);
        if (roleTokens.length) {
          const [nonMentionable] = await pool.execute(
            `SELECT id FROM server_roles WHERE server_id = ? AND mentionable = FALSE AND id IN (${roleTokens.map(() => '?').join(',')})`,
            [members[0].server_id, ...roleTokens],
          );
          if (nonMentionable.length) return false;
        }
      }
      let slowmoLimit = Number(members[0].rate_limit_per_user || 0);
      if (members[0].kind === 'thread') {
        const [parentRows] = await pool.execute(
          'SELECT c.rate_limit_per_user FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE m.id = (SELECT thread_parent_message_id FROM conversations WHERE id = ?) LIMIT 1',
          [row.conversation_id],
        );
        slowmoLimit = Number(parentRows[0]?.rate_limit_per_user || 0);
      }
      if (slowmoLimit > 0 && !hasPerm(bits, PERMISSIONS.MANAGE_MESSAGES)) {
        const [lastRows] = await pool.execute(
          'SELECT created_at FROM messages WHERE conversation_id = ? AND sender_id = ? ORDER BY created_at DESC LIMIT 1',
          [row.conversation_id, userId],
        );
        const rawLast = lastRows[0]?.created_at;
        const lastMs = rawLast instanceof Date ? rawLast.getTime() : new Date(`${String(rawLast).replace(' ', 'T')}Z`).getTime();
        if (Number.isFinite(lastMs) && Date.now() - lastMs < slowmoLimit * 1000) return false;
      }
    }
    if (!members[0].is_group && !members[0].server_id) {
      const [others] = await pool.execute('SELECT user_id FROM conversation_members WHERE conversation_id = ? AND user_id <> ?', [row.conversation_id, userId]);
      for (const other of others) {
        const [blocked] = await pool.execute('SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [userId, other.user_id, other.user_id, userId]);
        if (blocked.length) return false;
      }
    }
    return true;
  }
  if (table === 'global_messages') return row.sender_id === userId;
  if (table === 'announcement_messages') return admin && row.sender_id === userId;
  if (table === 'message_reactions') {
    if (row.user_id !== userId) return false;
    const [message] = await pool.execute('SELECT c.server_id, m.conversation_id FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ? AND cm.user_id = ? LIMIT 1', [row.message_id, userId]);
    if (message.length) {
      if (message[0].server_id) {
        if (await isTimedOut(userId, message[0].server_id)) return false;
        const bits = await computeChannelPermissions(userId, message[0].conversation_id);
        if (!hasPerm(bits, PERMISSIONS.VIEW_CHANNEL) || !hasPerm(bits, PERMISSIONS.ADD_REACTIONS)) return false;
      }
      return true;
    }
    const [publicMessage] = await pool.execute('SELECT 1 FROM global_messages WHERE id = ? UNION ALL SELECT 1 FROM announcement_messages WHERE id = ? LIMIT 1', [row.message_id, row.message_id]);
    return publicMessage.length > 0;
  }
  if (table === 'polls') {
    if (row.created_by !== userId || !['dm', 'global', 'announcement'].includes(row.channel)) return false;
    if (row.channel === 'dm') {
      const [members] = await pool.execute('SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1', [row.conversation_id, userId]);
      if (!members.length) return false;
      const [conv] = await pool.execute('SELECT server_id FROM conversations WHERE id = ? LIMIT 1', [row.conversation_id]);
      if (conv[0]?.server_id) {
        if (await isTimedOut(userId, conv[0].server_id)) return false;
        const bits = await computeChannelPermissions(userId, row.conversation_id);
        return hasPerm(bits, PERMISSIONS.VIEW_CHANNEL) && hasPerm(bits, PERMISSIONS.SEND_MESSAGES);
      }
      return true;
    }
    return row.channel !== 'announcement' || admin;
  }
  if (table === 'poll_options') {
    const [poll] = await pool.execute('SELECT created_by FROM polls WHERE id = ? LIMIT 1', [row.poll_id]);
    return poll[0]?.created_by === userId;
  }
  if (table === 'poll_votes') {
    if (row.user_id !== userId) return false;
    const [poll] = await pool.execute('SELECT p.id FROM polls p JOIN poll_options o ON o.poll_id = p.id WHERE p.id = ? AND o.id = ? AND p.closed_at IS NULL AND p.ends_at > CURRENT_TIMESTAMP(3)', [row.poll_id, row.option_id]);
    return poll.length > 0;
  }
  if (table === 'conversation_members') {
    if (row.role && row.role !== 'member') return false;
    const [targetConv] = await pool.execute('SELECT server_id, created_by FROM conversations WHERE id = ? LIMIT 1', [row.conversation_id]);
    if (targetConv[0]?.server_id) return false;
    if (admin) return true;
    if (row.user_id === userId) {
      if (targetConv[0]?.created_by === userId) return true;
    }
    const [member] = await pool.execute("SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? AND role IN ('owner','admin') LIMIT 1", [row.conversation_id, userId]);
    return member.length > 0;
  }
  if (table === 'conversations') {
    if (row.server_id) return false;
    if (row.kind && !['dm', 'group'].includes(row.kind)) return false;
    return row.created_by === userId;
  }
  if (table === 'profile_links') {
    if (row.user_id !== userId || !isValidProfileLink(row)) return false;
    const [countRows] = await pool.execute('SELECT COUNT(*) AS total FROM profile_links WHERE user_id = ?', [userId]);
    return Number(countRows[0]?.total || 0) < MAX_PROFILE_LINKS;
  }
  return access.sql !== '1 = 0' && admin;
}
