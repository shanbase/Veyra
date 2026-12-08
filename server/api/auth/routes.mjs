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
        'INSERT INTO profiles (id, username, display_name, username_set, badges) VALUES (?, ?, ?, TRUE, ?)',
        [userId, username, displayName, badges],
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
}
