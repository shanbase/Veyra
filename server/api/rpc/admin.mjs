import { pool, readPool } from '../../core/db.mjs';
import { adminCheck, boolParam } from './shared.mjs';
import { redisGetJson, redisSetJson } from '../../services/redis.mjs';

// Short-lived cache for expensive admin aggregates (counts/group-bys over
// the full message history). Memory first, Redis second; degrades to a
// plain compute when Redis is absent.
const adminCache = new Map();
async function cachedAdmin(key, ttlMs, fn) {
  const now = Date.now();
  const hit = adminCache.get(key);
  if (hit && hit.expires > now) return hit.value;
  try {
    const redisHit = await redisGetJson(key);
    if (redisHit) {
      adminCache.set(key, { value: redisHit, expires: now + ttlMs });
      return redisHit;
    }
  } catch { void 0; }
  const value = await fn();
  adminCache.set(key, { value, expires: now + ttlMs });
  try { await redisSetJson(key, value, Math.max(1, Math.round(ttlMs / 1000))); } catch { void 0; }
  return value;
}

export async function getUserRoleForAdmin(userId, targetUserId) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const [rows] = await readPool().execute('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role = \'super_admin\' DESC LIMIT 1', [targetUserId]);
  return rows[0]?.role ?? null;
}

export async function getAdminAnalyticsCounts(userId) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  return cachedAdmin('veyra:v1:admin:counts', 60_000, async () => {
    const [rows] = await readPool().query(`SELECT
      (SELECT COUNT(*) FROM profiles) AS totalUsers,
      (SELECT COUNT(*) FROM servers) AS totalServers,
      (SELECT COUNT(*) FROM servers WHERE is_verified) AS totalVerifiedServers,
      (SELECT COUNT(*) FROM conversations WHERE is_group = 0 AND server_id IS NULL) AS totalConversations,
      (SELECT COUNT(*) FROM conversations WHERE is_group = 1 AND server_id IS NULL) AS totalGroups,
      (SELECT COUNT(*) FROM messages) AS totalMessages,
      (SELECT COUNT(*) FROM friend_requests WHERE status = 'accepted') AS totalFriendships,
      (SELECT COUNT(*) FROM friend_requests WHERE status = 'pending') AS pendingFriendRequests,
      (SELECT COUNT(*) FROM global_messages) AS totalGlobalMessages,
      (SELECT COUNT(*) FROM announcement_messages) AS totalAnnouncements,
      (SELECT COUNT(*) FROM blocked_users) AS totalBlocked,
      (SELECT COUNT(*) FROM ignored_users) AS totalIgnored,
      (SELECT COALESCE(SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END), 0) FROM user_roles) AS totalAdmins,
      (SELECT COALESCE(SUM(CASE WHEN role = 'super_admin' THEN 1 ELSE 0 END), 0) FROM user_roles) AS totalSuperAdmins`);
    // Postgres folds unquoted aliases to lowercase (MariaDB preserves case),
    // and COUNT/SUM come back as strings — normalize to explicit camelCase
    // numbers so the dashboard reads the same shape on both dialects.
    const r = rows[0] || {};
    const num = (camel, lower) => Number(r[camel] ?? r[lower] ?? 0) || 0;
    return {
      totalUsers: num('totalUsers', 'totalusers'),
      totalServers: num('totalServers', 'totalservers'),
      totalVerifiedServers: num('totalVerifiedServers', 'totalverifiedservers'),
      totalConversations: num('totalConversations', 'totalconversations'),
      totalGroups: num('totalGroups', 'totalgroups'),
      totalMessages: num('totalMessages', 'totalmessages'),
      totalFriendships: num('totalFriendships', 'totalfriendships'),
      pendingFriendRequests: num('pendingFriendRequests', 'pendingfriendrequests'),
      totalGlobalMessages: num('totalGlobalMessages', 'totalglobalmessages'),
      totalAnnouncements: num('totalAnnouncements', 'totalannouncements'),
      totalBlocked: num('totalBlocked', 'totalblocked'),
      totalIgnored: num('totalIgnored', 'totalignored'),
      totalAdmins: num('totalAdmins', 'totaladmins'),
      totalSuperAdmins: num('totalSuperAdmins', 'totalsuperadmins'),
    };
  });
}

export async function getAdminDailyStats(userId, daysCount) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const days = Math.min(Math.max(Number(daysCount || 7), 1), 90);
  return cachedAdmin(`veyra:v1:admin:daily:${days}`, 60_000, async () => {
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - (days - 1));
    start.setUTCHours(0, 0, 0, 0);
    const startStr = start.toISOString().slice(0, 10);
    const dayKey = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));
    const fetchCounts = async (table) => {
      const [rows] = await readPool().query(
        `SELECT DATE(created_at) AS day, COUNT(*) AS c FROM ${table} WHERE created_at >= ? GROUP BY DATE(created_at)`,
        [startStr],
      );
      return new Map(rows.map((r) => [dayKey(r.day), Number(r.c || 0)]));
    };
    const [dmCounts, globalCounts, userCounts] = await Promise.all([
      fetchCounts('messages'),
      fetchCounts('global_messages'),
      fetchCounts('profiles'),
    ]);
    const out = [];
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setUTCDate(d.getUTCDate() + i);
      const key = d.toISOString().slice(0, 10);
      out.push({
        day: key,
        messages: dmCounts.get(key) || 0,
        global_messages: globalCounts.get(key) || 0,
        new_users: userCounts.get(key) || 0,
      });
    }
    return out;
  });
}

export async function getAdminTopUsers(userId, limitCount) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const limit = Math.min(Math.max(Number(limitCount || 10), 1), 100);
  return cachedAdmin(`veyra:v1:admin:topusers:${limit}`, 60_000, async () => {
    const [rows] = await readPool().execute(`SELECT p.id, p.username, p.display_name, p.avatar_url,
      COALESCE(m.message_count, 0) + COALESCE(gm.message_count, 0) AS message_count
      FROM profiles p
      LEFT JOIN (SELECT sender_id, COUNT(*) AS message_count FROM messages GROUP BY sender_id) m ON m.sender_id = p.id
      LEFT JOIN (SELECT sender_id, COUNT(*) AS message_count FROM global_messages GROUP BY sender_id) gm ON gm.sender_id = p.id
      ORDER BY message_count DESC LIMIT ?`, [limit]);
    return rows.map((row) => ({ ...row, message_count: Number(row.message_count || 0) }));
  });
}

export async function getAdminServers(userId) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const [rows] = await readPool().execute(
    `SELECT s.id, s.name, s.icon_url, s.is_public, s.is_verified, s.created_at,
            (SELECT COUNT(*) FROM server_members sm WHERE sm.server_id = s.id) AS member_count
     FROM servers s
     ORDER BY s.created_at DESC
     LIMIT 200`,
  );
  return rows.map((row) => ({
    ...row,
    is_public: Boolean(row.is_public),
    is_verified: Boolean(row.is_verified),
    member_count: Number(row.member_count || 0),
  }));
}

export async function adminSetServerVerified(userId, serverId, verified) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const target = String(serverId || '');
  if (!target) throw new Error('Server is required.');
  const flag = Boolean(verified);
  const [result] = await pool.execute(
    'UPDATE servers SET is_verified = ? WHERE id = ?',
    [boolParam(flag), target],
  );
  if (!result.affectedRows) throw new Error('Server not found.');
  return { id: target, is_verified: flag };
}

export async function adminSetProfileBadges(userId, targetUserId, badges) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const target = String(targetUserId || '');
  const list = Array.isArray(badges) ? badges : [];
  if (!target) throw new Error('Target user is required.');
  const [result] = await pool.execute(
    'UPDATE profiles SET badges = ? WHERE id = ?',
    [JSON.stringify(list), target],
  );
  if (!result.affectedRows) throw new Error('Profile not found.');
  return { badges: list };
}
