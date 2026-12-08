import { randomUUID } from 'node:crypto';
import { pool } from '../../core/db.mjs';
import { allowRequest, hashToken, randomToken, SESSION_DAYS, APP_URL, authenticateRequest } from './shared.mjs';

export function registerNativeAuthRoutes(app) {
  app.post('/api/auth/native/pair/start', async (req, res) => {
    if (!await allowRequest(req, res, 'native-pair-start', 30, 60 * 60 * 1000)) return;
    const clientId = String(req.body?.clientId || '');
    if (!['android', 'desktop'].includes(clientId)) return res.status(400).json({ error: 'Unsupported app type.' });
    const code = randomToken();
    const id = randomUUID();
    await pool.execute(
      'INSERT INTO auth_native_codes (id, code_hash, client_id, expires_at) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 5 MINUTE))',
      [id, hashToken(code), clientId],
    );
    res.json({ code, clientId, approveUrl: `${APP_URL}/pair?code=${encodeURIComponent(code)}&clientId=${encodeURIComponent(clientId)}`, expiresIn: 300 });
  });

  app.post('/api/auth/native/pair/approve', authenticateRequest, async (req, res) => {
    const code = String(req.body?.code || '');
    const [result] = await pool.execute(
      'UPDATE auth_native_codes SET user_id = ? WHERE code_hash = ? AND user_id IS NULL AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP(3)',
      [req.user.id, hashToken(code)],
    );
    if (!result.affectedRows) return res.status(400).json({ error: 'Pairing code is invalid, expired, or already approved.' });
    const [rows] = await pool.execute('SELECT client_id FROM auth_native_codes WHERE code_hash = ? LIMIT 1', [hashToken(code)]);
    res.json({ ok: true, clientId: rows[0]?.client_id });
  });

  app.post('/api/auth/native/exchange', async (req, res) => {
    if (!await allowRequest(req, res, 'native-exchange', 20)) return;
    const code = String(req.body?.code || '');
    const clientId = String(req.body?.clientId || '');
    if (code.length < 32 || code.length > 128 || !['android', 'desktop'].includes(clientId)) {
      return res.status(400).json({ error: 'Invalid pairing request.' });
    }
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        'SELECT id, user_id, client_id FROM auth_native_codes WHERE code_hash = ? AND client_id = ? AND consumed_at IS NULL AND expires_at > UTC_TIMESTAMP(3) LIMIT 1 FOR UPDATE',
        [hashToken(code), clientId],
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(400).json({ error: 'Pairing code is invalid or expired.' });
      }
      if (!rows[0].user_id) {
        await connection.rollback();
        return res.status(202).json({ pending: true });
      }
      const token = randomToken();
      await connection.execute(
        'INSERT INTO auth_sessions (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? DAY))',
        [randomUUID(), rows[0].user_id, hashToken(token), SESSION_DAYS],
      );
      await connection.execute('UPDATE auth_native_codes SET consumed_at = UTC_TIMESTAMP(3) WHERE id = ?', [rows[0].id]);
      const [users] = await connection.execute(
        'SELECT u.id, u.email, p.username, p.display_name FROM auth_users u JOIN profiles p ON p.id = u.id WHERE u.id = ? LIMIT 1',
        [rows[0].user_id],
      );
      await connection.commit();
      res.json({ token, clientId: rows[0].client_id, user: users[0] });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally { connection.release(); }
  });
}
