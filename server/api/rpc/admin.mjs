import { pool, readPool } from '../../core/db.mjs';
import { adminCheck } from './shared.mjs';

export async function getUserRoleForAdmin(userId, targetUserId) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const [rows] = await readPool().execute('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role = \'super_admin\' DESC LIMIT 1', [targetUserId]);
  return rows[0]?.role ?? null;
}

export async function getAdminAnalyticsCounts(userId) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const [rows] = await readPool().query(`SELECT
    (SELECT COUNT(*) FROM conversations WHERE is_group = 0) AS totalConversations,
    (SELECT COUNT(*) FROM messages) AS totalMessages,
    (SELECT COUNT(*) FROM friend_requests WHERE status = 'accepted') AS totalFriendships,
    (SELECT COUNT(*) FROM global_messages) AS totalGlobalMessages,
    (SELECT COUNT(*) FROM announcement_messages) AS totalAnnouncements`);
  return rows[0];
}

export async function getAdminDailyStats(userId, daysCount) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const days = Math.min(Math.max(Number(daysCount || 7), 1), 90);
  const [rows] = await readPool().query(`SELECT calendar.day,
    COALESCE((SELECT COUNT(*) FROM messages WHERE DATE(created_at) = calendar.day), 0) AS messages,
    COALESCE((SELECT COUNT(*) FROM global_messages WHERE DATE(created_at) = calendar.day), 0) AS global_messages,
    COALESCE((SELECT COUNT(*) FROM profiles WHERE DATE(created_at) = calendar.day), 0) AS new_users
    FROM (SELECT DATE_SUB(CURRENT_DATE(), INTERVAL seq DAY) AS day FROM (
      SELECT 0 AS seq UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24 UNION ALL SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28 UNION ALL SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL SELECT 32 UNION ALL SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL SELECT 36 UNION ALL SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40 UNION ALL SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL SELECT 44 UNION ALL SELECT 45 UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL SELECT 48 UNION ALL SELECT 49 UNION ALL SELECT 50 UNION ALL SELECT 51 UNION ALL SELECT 52 UNION ALL SELECT 53 UNION ALL SELECT 54 UNION ALL SELECT 55 UNION ALL SELECT 56 UNION ALL SELECT 57 UNION ALL SELECT 58 UNION ALL SELECT 59 UNION ALL SELECT 60 UNION ALL SELECT 61 UNION ALL SELECT 62 UNION ALL SELECT 63 UNION ALL SELECT 64 UNION ALL SELECT 65 UNION ALL SELECT 66 UNION ALL SELECT 67 UNION ALL SELECT 68 UNION ALL SELECT 69 UNION ALL SELECT 70 UNION ALL SELECT 71 UNION ALL SELECT 72 UNION ALL SELECT 73 UNION ALL SELECT 74 UNION ALL SELECT 75 UNION ALL SELECT 76 UNION ALL SELECT 77 UNION ALL SELECT 78 UNION ALL SELECT 79 UNION ALL SELECT 80 UNION ALL SELECT 81 UNION ALL SELECT 82 UNION ALL SELECT 83 UNION ALL SELECT 84 UNION ALL SELECT 85 UNION ALL SELECT 86 UNION ALL SELECT 87 UNION ALL SELECT 88 UNION ALL SELECT 89 UNION ALL SELECT 90
    ) seqs WHERE seq < ${days}) calendar ORDER BY calendar.day`);
  return rows;
}

export async function getAdminTopUsers(userId, limitCount) {
  if (!await adminCheck(userId)) throw new Error('Admin access required.');
  const limit = Math.min(Math.max(Number(limitCount || 10), 1), 100);
  const [rows] = await readPool().execute(`SELECT p.id, p.username, p.display_name, p.avatar_url,
    COALESCE(m.message_count, 0) + COALESCE(gm.message_count, 0) AS message_count
    FROM profiles p
    LEFT JOIN (SELECT sender_id, COUNT(*) AS message_count FROM messages GROUP BY sender_id) m ON m.sender_id = p.id
    LEFT JOIN (SELECT sender_id, COUNT(*) AS message_count FROM global_messages GROUP BY sender_id) gm ON gm.sender_id = p.id
    ORDER BY message_count DESC LIMIT ?`, [limit]);
  return rows;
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
