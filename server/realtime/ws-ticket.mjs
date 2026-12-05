import { createHmac, timingSafeEqual } from 'node:crypto';

// Short-lived per-user tickets for the realtime WebSocket endpoint. The API
// mints them (GET /api/realtime/ws-ticket, session-authenticated); the WS hub
// verifies them on upgrade and binds the connection to the ticket's userId.
// This replaces the old shared REALTIME_SECRET-in-the-bundle handshake, which
// let anyone who read the JS bundle connect and subscribe to arbitrary topics.
//
// Ticket format: `${userId}.${expUnix}.${base64url-hmac}` where the MAC covers
// `${userId}.${expUnix}`. userId is a UUID (no dots), so splitting on '.' is
// unambiguous.

const TTL_SECONDS = 24 * 60 * 60;

function secret() {
  return String(
    process.env.WS_TICKET_SECRET
    || process.env.REALTIME_SECRET
    || process.env.SUPABASE_SERVICE_ROLE_KEY
    || '',
  ).trim();
}

export function wsTicketsEnabled() {
  return Boolean(secret());
}

export function issueWsTicket(userId) {
  const key = secret();
  if (!key || !userId) return null;
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  const body = `${userId}.${exp}`;
  const sig = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${sig}`;
}

// Returns the ticket's userId, or null when the ticket is malformed, forged,
// or expired.
export function verifyWsTicket(ticket) {
  const key = secret();
  if (!key || typeof ticket !== 'string') return null;
  const parts = ticket.split('.');
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (!userId || !/^\d+$/.test(exp) || Number(exp) < Math.floor(Date.now() / 1000)) return null;
  const expected = createHmac('sha256', key).update(`${userId}.${exp}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return userId;
}
