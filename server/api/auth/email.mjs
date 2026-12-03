import { randomUUID } from 'node:crypto';
import { pool } from '../../core/db.mjs';
import { hashToken, randomToken, escapeHtml, APP_URL, EMAIL_TOKEN_HOURS } from './shared.mjs';

export async function sendSequenzyEmail(to, subject, html) {
  if (!process.env.SEQUENZY_API_KEY) throw new Error('Email delivery is not configured. Set SEQUENZY_API_KEY on the server.');
  const response = await fetch('https://api.sequenzy.com/api/v1/transactional/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.SEQUENZY_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, subject, body: html, trackAs: 'veyra-auth' }),
  });
  if (!response.ok) throw new Error(`Sequenzy email delivery failed (${response.status}).`);
}

export async function verifyCaptcha(token, remoteIp) {
  if (!process.env.HCAPTCHA_SECRET) {
    if (process.env.VITE_HCAPTCHA_SITE_KEY) throw new Error('hCaptcha is enabled in the frontend but HCAPTCHA_SECRET is missing on the API server.');
    return;
  }
  if (!token) throw Object.assign(new Error('Complete the captcha challenge.'), { status: 400 });
  const body = new URLSearchParams({ secret: process.env.HCAPTCHA_SECRET, response: token });
  if (remoteIp) body.set('remoteip', remoteIp);
  const response = await fetch('https://api.hcaptcha.com/siteverify', { method: 'POST', body });
  const result = await response.json();
  if (!result.success) throw Object.assign(new Error('Captcha verification failed. Please try again.'), { status: 400 });
}

export async function createEmailToken(userId, email, purpose) {
  const token = randomToken();
  await pool.execute('DELETE FROM auth_email_tokens WHERE user_id = ? AND purpose = ?', [userId, purpose]);
  await pool.execute(
    'INSERT INTO auth_email_tokens (id, user_id, token_hash, purpose, expires_at) VALUES (?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(3), INTERVAL ? HOUR))',
    [randomUUID(), userId, hashToken(token), purpose, EMAIL_TOKEN_HOURS],
  );
  const link = purpose === 'confirm'
    ? `${APP_URL}/auth?token=${encodeURIComponent(token)}`
    : `${APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  const name = escapeHtml(email);
  const isConfirm = purpose === 'confirm';
  await sendSequenzyEmail(
    email,
    isConfirm ? 'Confirm your Veyra email' : 'Reset your Veyra password',
    `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171717"><h1>${isConfirm ? 'Confirm your email' : 'Reset your password'}</h1><p>${isConfirm ? `Confirm the email address ${name} to finish creating your Veyra account.` : 'We received a request to reset your Veyra password.'}</p><p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#171717;color:white;text-decoration:none;border-radius:8px">${isConfirm ? 'Confirm email' : 'Reset password'}</a></p><p>This link expires in ${EMAIL_TOKEN_HOURS} hours. If you did not request this, you can ignore this email.</p></div>`,
  );
}
