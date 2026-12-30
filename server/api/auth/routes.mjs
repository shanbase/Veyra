import { randomUUID } from 'node:crypto';
import { pool } from '../../core/db.mjs';
import {
  allowRequest, hashToken, normalizeEmail, passwordHash, passwordMatches,
  createSession, cookieValue, COOKIE, invalidateSessionHashes,
  authenticateRequest, requestSessionToken, foundingMemberBadgeValue,
} from './shared.mjs';
import { verifyCaptcha, createEmailToken } from './email.mjs';

// Valid-format stand-in hash so login always pays the scrypt cost, even for
// unknown emails (no account-enumeration timing oracle).
const DUMMY_PASSWORD_HASH = `${'0'.repeat(32)}:${'0'.repeat(128)}`;

// Deterministic base-avatar assignment for signup (mirrors src/lib/avatars.ts).
// Users can't choose — one of 5 designs is picked by hashing the user ID, so
// the same user ID always receives the same avatar.
const BASE_AVATARS = [
  '/avatars/base/flower.svg',
  '/avatars/base/planet.svg',
  '/avatars/base/lightning.svg',
  '/avatars/base/message.svg',
  '/avatars/base/crystal.svg',
];

function baseAvatarIndex(userId) {
  let hash = 5381;
  for (let i = 0; i < userId.length; i++) {
    hash = ((hash << 5) + hash) + userId.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % BASE_AVATARS.length;
}

export function registerAccountAuthRoutes(app) {
  app.post('/api/auth/signup', async (req, res) => {
    if (!await allowRequest(req, res, 'signup', 5, 60 * 60 * 1000)) return;
    await verifyCaptcha(req.body?.captchaToken, req.ip);
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');
    const username = String(req.body?.username || email.split('@')[0]).trim().slice(0, 32);
    const displayName = String(req.body?.display_name || username).trim().slice(0, 80);
    if (!email.includes('@') || password.length < 8 || !username) return res.status(400).json({ error: 'Enter a valid email, username, and password of at least 8 characters.' });
    const userId = randomUUID();
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('INSERT INTO auth_users (id, email, password_hash) VALUES (?, ?, ?)', [userId, email, await passwordHash(password)]);
      const badges = await foundingMemberBadgeValue(connection);
      await connection.execute(
        'INSERT INTO profiles (id, username, display_name, username_set, badges, avatar_url) VALUES (?, ?, ?, TRUE, ?, ?)',
        [userId, username, displayName, badges, BASE_AVATARS[baseAvatarIndex(userId)]],
      );
      await connection.execute("INSERT INTO user_roles (id, user_id, role) VALUES (?, ?, 'user')", [randomUUID(), userId]);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error.code === 'ER_DUP_ENTRY') {
        const [existing] = await pool.execute('SELECT id, email, email_verified_at FROM auth_users WHERE email = ? LIMIT 1', [email]);
        if (existing.length && !existing[0].email_verified_at) {
          try {
            await createEmailToken(existing[0].id, email, 'confirm');
            return res.status(201).json({ ok: true, message: 'A new confirmation email was sent. Check your inbox.' });
          } catch (mailError) {
            console.error('Confirmation email retry failed:', mailError);
            return res.status(502).json({ error: 'Could not send the confirmation email right now.' });
          }
        }
        return res.status(409).json({ error: 'That email or username is already in use.' });
      }
      throw error;
    } finally { connection.release(); }
    try { await createEmailToken(userId, email, 'confirm'); }
    catch (error) { console.error('Confirmation email failed:', error); return res.status(502).json({ error: 'Account created, but the confirmation email could not be sent. Please try again later.' }); }
    res.status(201).json({ ok: true, message: 'Account created. Check your email to confirm your address.' });
  });

  app.post('/api/auth/login', async (req, res) => {
    if (!await allowRequest(req, res, 'login', 20)) return;
    await verifyCaptcha(req.body?.captchaToken, req.ip);
    const email = normalizeEmail(req.body?.email);
    const [rows] = await pool.execute('SELECT id, email, password_hash, email_verified_at FROM auth_users WHERE email = ? LIMIT 1', [email]);
    const user = rows[0];
    const passwordOk = await passwordMatches(String(req.body?.password || ''), user?.password_hash || DUMMY_PASSWORD_HASH);
    if (!user || !passwordOk) return res.status(401).json({ error: 'Email or password is incorrect.' });
    if (!user.email_verified_at) return res.status(403).json({ error: 'Please confirm your email before signing in.' });
    const [profileRows] = await pool.execute('SELECT status FROM profiles WHERE id = ? LIMIT 1', [user.id]);
    const accountStatus = profileRows[0]?.status || null;
    if (accountStatus === 'deleted' || accountStatus === 'blocked' || accountStatus === 'suspended') {
      return res.status(403).json({ error: 'This account is unavailable.' });
    }
    // Self-disabled accounts reactivate simply by signing in again.
    if (accountStatus === 'disabled') {
      await pool.execute('UPDATE profiles SET status = NULL WHERE id = ?', [user.id]);
    }
    await createSession(user.id, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', authenticateRequest, (req, res) => res.json({ user: req.user }));
  app.post('/api/auth/logout', async (req, res) => {
    const authorization = String(req.headers.authorization || '');
    const bearerToken = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : null;
    const cookieToken = cookieValue(req, COOKIE);
    const tokens = [...new Set([bearerToken, cookieToken].filter(Boolean))];
    const hashes = tokens.map(hashToken);
    if (hashes.length) {
      await pool.execute(`DELETE FROM auth_sessions WHERE token_hash IN (${hashes.map(() => '?').join(',')})`, hashes);
      await invalidateSessionHashes(...hashes);
    }
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    res.json({ ok: true });
  });

  app.post('/api/auth/forgot', async (req, res) => {
    if (!await allowRequest(req, res, 'forgot', 5, 60 * 60 * 1000)) return;
    await verifyCaptcha(req.body?.captchaToken, req.ip);
    const email = normalizeEmail(req.body?.email);
    const [rows] = await pool.execute('SELECT id, email FROM auth_users WHERE email = ? AND email_verified_at IS NOT NULL LIMIT 1', [email]);
    if (rows.length) {
      try { await createEmailToken(rows[0].id, rows[0].email, 'reset'); }
      catch (error) { console.error('Password reset email failed:', error); return res.status(502).json({ error: 'Could not send reset email right now.' }); }
    }
    res.json({ ok: true, message: 'If that account exists, a password reset link has been sent.' });
  });

  app.post('/api/auth/resend-confirmation', async (req, res) => {
    if (!await allowRequest(req, res, 'resend-confirm', 5, 60 * 60 * 1000)) return;
    await verifyCaptcha(req.body?.captchaToken, req.ip);
    const email = normalizeEmail(req.body?.email);
    const [rows] = await pool.execute('SELECT id, email, email_verified_at FROM auth_users WHERE email = ? LIMIT 1', [email]);
    if (rows.length && !rows[0].email_verified_at) {
      try { await createEmailToken(rows[0].id, rows[0].email, 'confirm'); }
      catch (error) { console.error('Confirmation resend failed:', error); return res.status(502).json({ error: 'Could not send the confirmation email right now.' }); }
    }
    res.json({ ok: true, message: 'If that account still needs confirmation, a new email is on its way.' });
  });

  app.post('/api/auth/verify', async (req, res) => {
    if (!await allowRequest(req, res, 'verify', 30, 60 * 60 * 1000)) return;
    const token = String(req.body?.token || '');
    const [rows] = await pool.execute("SELECT id, user_id FROM auth_email_tokens WHERE token_hash = ? AND purpose = 'confirm' AND expires_at > UTC_TIMESTAMP(3) LIMIT 1", [hashToken(token)]);
    if (!rows.length) return res.status(400).json({ error: 'Verification link is invalid or expired.' });
    await pool.execute('UPDATE auth_users SET email_verified_at = UTC_TIMESTAMP(3) WHERE id = ?', [rows[0].user_id]);
    await pool.execute('DELETE FROM auth_email_tokens WHERE id = ?', [rows[0].id]);
    res.json({ ok: true });
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    if (!await allowRequest(req, res, 'reset-password', 30, 60 * 60 * 1000)) return;
    const token = String(req.body?.token || '');
    const password = String(req.body?.password || '');
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const [rows] = await pool.execute('SELECT id, user_id FROM auth_email_tokens WHERE token_hash = ? AND purpose = \'reset\' AND expires_at > UTC_TIMESTAMP(3) LIMIT 1', [hashToken(token)]);
    if (!rows.length) return res.status(400).json({ error: 'Reset link is invalid or expired.' });
    await pool.execute('UPDATE auth_users SET password_hash = ? WHERE id = ?', [await passwordHash(password), rows[0].user_id]);
    await pool.execute('DELETE FROM auth_email_tokens WHERE user_id = ? AND purpose = \'reset\'', [rows[0].user_id]);
    const [stale] = await pool.execute('SELECT token_hash FROM auth_sessions WHERE user_id = ?', [rows[0].user_id]);
    await pool.execute('DELETE FROM auth_sessions WHERE user_id = ?', [rows[0].user_id]);
    await invalidateSessionHashes(...stale.map((row) => row.token_hash));
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', authenticateRequest, async (req, res) => {
    const password = String(req.body?.password || '');
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    const [rows] = await pool.execute('SELECT password_hash FROM auth_users WHERE id = ?', [req.user.id]);
    if (!(await passwordMatches(String(req.body?.current_password || ''), rows[0]?.password_hash || ''))) return res.status(400).json({ error: 'Current password is incorrect.' });
    await pool.execute('UPDATE auth_users SET password_hash = ? WHERE id = ?', [await passwordHash(password), req.user.id]);
    const [stale] = await pool.execute('SELECT token_hash FROM auth_sessions WHERE user_id = ?', [req.user.id]);
    await pool.execute('DELETE FROM auth_sessions WHERE user_id = ?', [req.user.id]);
    await invalidateSessionHashes(...stale.map((row) => row.token_hash));
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    res.json({ ok: true, message: 'Password updated. Please sign in again.' });
  });

  app.get('/api/auth/sessions', authenticateRequest, async (req, res) => {
    const currentHash = hashToken(requestSessionToken(req) || '');
    const [rows] = await pool.execute(
      'SELECT id, token_hash, created_at, expires_at FROM auth_sessions WHERE user_id = ? AND expires_at > UTC_TIMESTAMP(3) ORDER BY created_at DESC',
      [req.user.id],
    );
    res.json({
      sessions: rows.map(({ token_hash, ...session }) => ({
        ...session,
        current: Boolean(currentHash) && token_hash === currentHash,
      })),
    });
  });

  app.post('/api/auth/sessions/revoke', authenticateRequest, async (req, res) => {
    const currentHash = hashToken(requestSessionToken(req) || '');
    if (req.body?.others === true) {
      const [stale] = await pool.execute(
        'SELECT token_hash FROM auth_sessions WHERE user_id = ? AND token_hash <> ?',
        [req.user.id, currentHash],
      );
      const [result] = await pool.execute(
        'DELETE FROM auth_sessions WHERE user_id = ? AND token_hash <> ?',
        [req.user.id, currentHash],
      );
      await invalidateSessionHashes(...stale.map((row) => row.token_hash));
      return res.json({ ok: true, revoked: result.affectedRows });
    }
    const sessionId = String(req.body?.session_id || '');
    if (!sessionId) return res.status(400).json({ error: 'session_id is required.' });
    const [rows] = await pool.execute(
      'SELECT token_hash FROM auth_sessions WHERE id = ? AND user_id = ? LIMIT 1',
      [sessionId, req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: 'Session not found.' });
    await pool.execute('DELETE FROM auth_sessions WHERE id = ? AND user_id = ?', [sessionId, req.user.id]);
    await invalidateSessionHashes(rows[0].token_hash);
    if (rows[0].token_hash === currentHash) {
      res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    }
    res.json({ ok: true });
  });

  app.post('/api/auth/change-email', authenticateRequest, async (req, res) => {
    if (!await allowRequest(req, res, 'change-email', 5, 60 * 60 * 1000)) return;
    const email = normalizeEmail(req.body?.email);
    if (!email.includes('@') || email.length > 320) return res.status(400).json({ error: 'Enter a valid email address.' });
    const [rows] = await pool.execute('SELECT email, password_hash FROM auth_users WHERE id = ? LIMIT 1', [req.user.id]);
    const current = rows[0];
    if (!current) return res.status(404).json({ error: 'Account not found.' });
    if (email === current.email) return res.status(400).json({ error: 'That is already the email on this account.' });
    if (!(await passwordMatches(String(req.body?.current_password || ''), current.password_hash || ''))) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const [dup] = await pool.execute('SELECT id FROM auth_users WHERE email = ? AND id <> ? LIMIT 1', [email, req.user.id]);
    if (dup.length) return res.status(409).json({ error: 'That email is already in use.' });
    // Send the confirmation before swapping the address: if mail fails the
    // account stays on the old email instead of ending up unverified.
    try { await createEmailToken(req.user.id, email, 'confirm'); }
    catch (error) {
      console.error('Change-email confirmation failed:', error);
      return res.status(502).json({ error: 'Could not send a confirmation email to the new address. Nothing was changed.' });
    }
    await pool.execute('UPDATE auth_users SET email = ?, email_verified_at = NULL WHERE id = ?', [email, req.user.id]);
    const [stale] = await pool.execute('SELECT token_hash FROM auth_sessions WHERE user_id = ?', [req.user.id]);
    await pool.execute('DELETE FROM auth_sessions WHERE user_id = ?', [req.user.id]);
    await invalidateSessionHashes(...stale.map((row) => row.token_hash));
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    res.json({ ok: true, message: 'Confirmation sent to your new email. Verify it, then sign in.' });
  });

  const revokeAllSessions = async (userId) => {
    const [stale] = await pool.execute('SELECT token_hash FROM auth_sessions WHERE user_id = ?', [userId]);
    await pool.execute('DELETE FROM auth_sessions WHERE user_id = ?', [userId]);
    await invalidateSessionHashes(...stale.map((row) => row.token_hash));
  };

  app.post('/api/auth/account/disable', authenticateRequest, async (req, res) => {
    if (!await allowRequest(req, res, 'account-disable', 5, 60 * 60 * 1000)) return;
    const [rows] = await pool.execute('SELECT password_hash FROM auth_users WHERE id = ? LIMIT 1', [req.user.id]);
    if (!(await passwordMatches(String(req.body?.current_password || ''), rows[0]?.password_hash || ''))) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    await pool.execute("UPDATE profiles SET status = 'disabled' WHERE id = ?", [req.user.id]);
    await revokeAllSessions(req.user.id);
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    res.json({ ok: true, message: 'Account disabled. Sign in with your password any time to reactivate it.' });
  });

  app.post('/api/auth/account/delete', authenticateRequest, async (req, res) => {
    if (!await allowRequest(req, res, 'account-delete', 3, 60 * 60 * 1000)) return;
    if (String(req.body?.confirmation || '') !== 'DELETE') {
      return res.status(400).json({ error: 'Type DELETE to confirm account deletion.' });
    }
    const [rows] = await pool.execute('SELECT password_hash FROM auth_users WHERE id = ? LIMIT 1', [req.user.id]);
    if (!(await passwordMatches(String(req.body?.current_password || ''), rows[0]?.password_hash || ''))) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const userId = req.user.id;
    const shortId = userId.replace(/-/g, '').slice(0, 8);
    const connection = await pool.getConnection();
    let staleHashes = [];
    try {
      await connection.beginTransaction();
      const [stale] = await connection.execute('SELECT token_hash FROM auth_sessions WHERE user_id = ?', [userId]);
      staleHashes = stale.map((row) => row.token_hash);
      // Tombstone the profile instead of hard-deleting rows: messages and
      // DM history keep a stable author that renders as "Deleted User",
      // and no FK cascades take other people's data with them.
      await connection.execute(
        `UPDATE profiles SET
           status = 'deleted',
           username = ?,
           display_name = 'Deleted User',
           avatar_url = NULL,
           banner_url = NULL,
           banner_gradient = NULL,
           banner_media_kind = 'image',
           banner_media_duration_ms = NULL,
           bio = NULL,
           pronouns = NULL,
           custom_status_text = NULL,
           custom_status_emoji = NULL,
           custom_status_set_at = NULL,
           custom_status_expires_at = NULL,
           interests = NULL,
           languages_spoken = NULL,
           profile_song = NULL,
           profile_layout = NULL,
           badges = NULL,
           tag_server_id = NULL,
           allow_friend_requests = FALSE,
           allow_message_requests = FALSE
         WHERE id = ?`,
        [`deleted-${shortId}`, userId],
      );
      await connection.execute(
        'UPDATE auth_users SET email = ?, password_hash = ?, email_verified_at = NULL WHERE id = ?',
        [`deleted-${shortId}@deleted.invalid`, DUMMY_PASSWORD_HASH, userId],
      );
      const deletes = [
        ['DELETE FROM auth_sessions WHERE user_id = ?', [userId]],
        ['DELETE FROM auth_native_codes WHERE user_id = ?', [userId]],
        ['DELETE FROM auth_email_tokens WHERE user_id = ?', [userId]],
        ['DELETE FROM auth_identities WHERE user_id = ?', [userId]],
        ['DELETE FROM native_push_tokens WHERE user_id = ?', [userId]],
        ['DELETE FROM profile_links WHERE user_id = ?', [userId]],
        ['DELETE FROM profile_friend_codes WHERE user_id = ?', [userId]],
        ['DELETE FROM notification_preferences WHERE user_id = ?', [userId]],
        ['DELETE FROM notification_digest_state WHERE user_id = ?', [userId]],
        ['DELETE FROM user_notifications WHERE user_id = ?', [userId]],
        ['DELETE FROM pinned_conversations WHERE user_id = ?', [userId]],
        ['DELETE FROM user_server_state WHERE user_id = ?', [userId]],
        ['DELETE FROM user_roles WHERE user_id = ?', [userId]],
        ['DELETE FROM server_members WHERE user_id = ?', [userId]],
        ['DELETE FROM conversation_members WHERE user_id = ? AND conversation_id IN (SELECT id FROM conversations WHERE server_id IS NOT NULL)', [userId]],
        ['DELETE FROM friend_requests WHERE sender_id = ? OR receiver_id = ?', [userId, userId]],
        ['DELETE FROM blocked_users WHERE blocker_id = ? OR blocked_id = ?', [userId, userId]],
        ['DELETE FROM ignored_users WHERE ignorer_id = ? OR ignored_id = ?', [userId, userId]],
      ];
      for (const [sql, args] of deletes) await connection.execute(sql, args);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    await invalidateSessionHashes(...staleHashes);
    res.clearCookie(COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    res.json({ ok: true, message: 'Account deleted.' });
  });
}
