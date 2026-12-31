import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pool, isPostgres } from '../core/db.mjs';
import { publishMariaDbChanges } from '../realtime/realtime.mjs';
import { sendCallUpdateToUsers, sendCallRingToUsers } from './notifications.mjs';

// Authoritative call state. call_sessions is the single source of truth for
// ring/active/end transitions; call_participants tracks who is inside the
// LiveKit room; call_history is the persistent log shown in conversations.
// Every transition is idempotent so duplicate signals (retries, multi-device,
// LiveKit webhook + client action racing) converge to the same state.

export const CALL_RING_TTL_MS = 45_000;
const CALL_ACTION_TOKEN_TTL_SEC = 15 * 60;
const TERMINAL_STATES = new Set(['ended', 'declined', 'missed', 'cancelled']);

function callActionSecret() {
  return process.env.CALL_ACTION_SECRET
    || process.env.LIVEKIT_API_SECRET
    || process.env.SUPABASE_SERVICE_ROLE_KEY
    || '';
}

export function signCallAction(callId, userId, ttlSec = CALL_ACTION_TOKEN_TTL_SEC) {
  const secret = callActionSecret();
  if (!secret || !callId || !userId) return '';
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = createHmac('sha256', secret).update(`veyra-call:${callId}:${userId}:${exp}`).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyCallAction(callId, userId, token) {
  const secret = callActionSecret();
  if (!secret || !callId || !userId || !token) return false;
  const [expRaw, sig] = String(token).split('.');
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || !sig || exp * 1000 < Date.now()) return false;
  const expected = createHmac('sha256', secret).update(`veyra-call:${callId}:${userId}:${exp}`).digest('base64url');
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
}

async function conversationMemberIds(conversationId) {
  const [rows] = await pool.execute(
    'SELECT user_id FROM conversation_members WHERE conversation_id = ?',
    [conversationId],
  );
  return rows.map((r) => r.user_id).filter(Boolean);
}

async function conversationKind(conversationId) {
  const [rows] = await pool.execute(
    'SELECT is_group FROM conversations WHERE id = ? LIMIT 1',
    [conversationId],
  );
  return rows[0] || null;
}

export function callRoomFor(conversation, conversationId) {
  return conversation?.is_group ? `gc:${conversationId}` : `dm:${conversationId}`;
}

export async function createCallSession({ callerId, conversationId, video }) {
  const conv = await conversationKind(conversationId);
  if (!conv) return { error: 'Conversation not found.', status: 404 };
  const memberIds = await conversationMemberIds(conversationId);
  if (!memberIds.includes(callerId)) return { error: 'You are not a member of this conversation.', status: 403 };

  // One live call per conversation: a second attempt while ringing/active is
  // rejected so clients converge on the existing session.
  const [live] = await pool.execute(
    "SELECT id, state FROM call_sessions WHERE conversation_id = ? AND state IN ('ringing','active') ORDER BY rang_at DESC LIMIT 1",
    [conversationId],
  );
  if (live.length) return { error: 'A call is already in progress.', status: 409, callId: live[0].id, state: live[0].state };

  const callId = randomUUID();
  const room = callRoomFor(conv, conversationId);
  await pool.execute(
    `INSERT INTO call_sessions (id, conversation_id, caller_id, video, state, room, rang_at, expires_at)
     VALUES (?, ?, ?, ?, 'ringing', ?, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3) + INTERVAL ? SECOND)`,
    [callId, conversationId, callerId, !!video, room, CALL_RING_TTL_MS / 1000],
  );
  await pool.execute(
    isPostgres
      ? 'INSERT INTO call_participants (call_id, user_id, joined_at) VALUES (?, ?, UTC_TIMESTAMP(3)) ON CONFLICT (call_id, user_id) DO NOTHING'
      : 'INSERT INTO call_participants (call_id, user_id, joined_at) VALUES (?, ?, UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)',
    [callId, callerId],
  );
  return { callId, room, memberIds };
}

export async function getCallSession(callId) {
  const [rows] = await pool.execute('SELECT * FROM call_sessions WHERE id = ? LIMIT 1', [callId]);
  return rows[0] || null;
}

async function sessionMembers(call) {
  return conversationMemberIds(call.conversation_id);
}

// A 1:1 (dm:) call has exactly two conversation members. Hanging up there
// ends the call for everyone; group (gc:) and voice-channel calls only
// finalize when the room empties (see applyCallAction / webhook sync).
function isDirectCall(call, members) {
  return String(call?.room || '').startsWith('dm:') && Array.isArray(members) && members.length === 2;
}

async function activeParticipantCount(callId) {
  const [rows] = await pool.execute(
    'SELECT COUNT(*) AS n FROM call_participants WHERE call_id = ? AND left_at IS NULL',
    [callId],
  );
  return Number(rows[0]?.n || 0);
}

function outcomeFor(call, action) {
  if (action === 'decline') return 'declined';
  if (action === 'cancel') return 'cancelled';
  if (action === 'expire') return 'missed';
  if (call.answered_at) return 'completed';
  return 'missed';
}

async function finalizeCall(call, outcome) {
  const answered = call.answered_at ? new Date(call.answered_at).getTime() : null;
  const ended = new Date();
  const duration = answered ? Math.max(0, Math.round((ended.getTime() - answered) / 1000)) : 0;
  await pool.execute(
    `UPDATE call_sessions SET state = ?, ended_at = UTC_TIMESTAMP(3), duration_seconds = ? WHERE id = ? AND state NOT IN ('ended','declined','missed','cancelled')`,
    [outcome === 'completed' ? 'ended' : outcome, duration, call.id],
  );
  const historyInsert = `INSERT INTO call_history (id, conversation_id, caller_id, video, outcome, rang_at, answered_at, ended_at, duration_seconds)
     VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), ?)`;
  const historyParams = [call.id, call.conversation_id, call.caller_id, !!call.video, outcome,
    call.rang_at, call.answered_at, duration];
  if (isPostgres) {
    await pool.execute(`${historyInsert} ON CONFLICT (id) DO NOTHING`, historyParams);
  } else {
    await pool.execute(`${historyInsert} ON DUPLICATE KEY UPDATE id = id`, historyParams);
  }
  try {
    await publishMariaDbChanges([{
      table: 'call_history',
      eventType: 'INSERT',
      operation: 'insert',
      values: {
        id: call.id,
        conversation_id: call.conversation_id,
        caller_id: call.caller_id,
        outcome,
        video: !!call.video,
        rang_at: call.rang_at,
        answered_at: call.answered_at,
        duration_seconds: duration,
      },
      columns: ['id', 'conversation_id', 'caller_id', 'outcome', 'video', 'rang_at', 'answered_at', 'duration_seconds'],
    }], call.caller_id);
  } catch { void 0; }
}

async function publishCallChange(call, columns = ['state'], eventType = 'UPDATE', extra = {}) {
  try {
    await publishMariaDbChanges([{
      table: 'call_sessions',
      eventType,
      operation: eventType === 'INSERT' ? 'insert' : 'update',
      values: { id: call.id, conversation_id: call.conversation_id, caller_id: call.caller_id, video: !!call.video, state: call.state, ...extra },
      columns,
    }], call.caller_id);
  } catch { void 0; }
}

// Broadcast the initial ringing INSERT so web/desktop clients ring even when
// no native FCM path exists for them.
export async function publishCallRinging(call) {
  await publishCallChange(call, ['state', 'video', 'rang_at'], 'INSERT');
}

// Tell every member's devices (FCM) that the call ended so native rings and
// ongoing-call UI stop even when the app is closed.
export async function notifyCallEnded(call, actionLabel) {
  try {
    const members = await sessionMembers(call);
    await sendCallUpdateToUsers(members, {
      call_id: call.id,
      conversation_id: call.conversation_id,
      action: actionLabel,
    });
  } catch { void 0; }
}

// Ring every other conversation member's devices with a data-only,
// high-priority FCM message. The payload carries a per-user HMAC action
// token so native Accept/Decline can call back without a session.
export async function ringCallMembers({ call, caller, apiUrl }) {
  try {
    const [rows] = await pool.execute(
      `SELECT n.user_id, n.token FROM native_push_tokens n
       JOIN conversation_members m ON m.user_id = n.user_id AND m.conversation_id = ?
       WHERE n.enabled = TRUE AND n.user_id != ?`,
      [call.conversation_id, call.caller_id],
    );
    const byUser = new Map();
    for (const row of rows) {
      if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
      byUser.get(row.user_id).push(row.token);
    }
    const callerName = caller?.display_name || caller?.username || 'Someone';
    const avatarUrl = caller?.avatar_url || '';
    await Promise.all([...byUser].map(([userId, tokens]) =>
      sendCallRingToUsers(tokens, {
        type: 'veyra_call',
        call_id: call.id,
        conversation_id: call.conversation_id,
        video: call.video ? 'true' : 'false',
        caller_id: call.caller_id,
        callee_id: userId,
        caller_name: callerName,
        avatar_url: avatarUrl,
        action_token: signCallAction(call.id, userId),
        api_url: apiUrl || '',
        ring_ttl_ms: String(CALL_RING_TTL_MS),
      })));
  } catch { void 0; }
}

async function joinParticipant(callId, userId) {
  if (isPostgres) {
    await pool.execute(
      `INSERT INTO call_participants (call_id, user_id, joined_at, left_at) VALUES (?, ?, UTC_TIMESTAMP(3), NULL)
       ON CONFLICT (call_id, user_id) DO UPDATE SET left_at = NULL, joined_at = CASE WHEN call_participants.left_at IS NULL THEN call_participants.joined_at ELSE UTC_TIMESTAMP(3) END`,
      [callId, userId],
    );
  } else {
    await pool.execute(
      'INSERT INTO call_participants (call_id, user_id, joined_at, left_at) VALUES (?, ?, UTC_TIMESTAMP(3), NULL) ON DUPLICATE KEY UPDATE left_at = NULL, joined_at = IF(left_at IS NULL, joined_at, UTC_TIMESTAMP(3))',
      [callId, userId],
    );
  }
}

async function leaveParticipant(callId, userId) {
  await pool.execute(
    'UPDATE call_participants SET left_at = UTC_TIMESTAMP(3) WHERE call_id = ? AND user_id = ? AND left_at IS NULL',
    [callId, userId],
  );
}

// A non-caller declining a ringing call. 1:1 calls finalize for everyone;
// group calls must not die because one member declined — record the decline
// as a left participant row and only finalize once every non-caller member
// has declined (lazy expiry handles members who never respond).
async function declineRingingCall(call, members, userId) {
  if (isDirectCall(call, members)) {
    await finalizeCall(call, 'declined');
    await publishCallChange({ ...call, state: 'declined' }, ['state', 'ended_at']);
    await notifyCallEnded(call, 'declined');
    return { ok: true, state: 'declined', call };
  }
  await joinParticipant(call.id, userId);
  await leaveParticipant(call.id, userId);
  const [rows] = await pool.execute(
    'SELECT COUNT(*) AS n FROM call_participants WHERE call_id = ? AND left_at IS NOT NULL AND user_id != ?',
    [call.id, call.caller_id],
  );
  const declinedCount = Number(rows[0]?.n || 0);
  if (declinedCount >= Math.max(1, members.length - 1)) {
    await finalizeCall(call, 'declined');
    await publishCallChange({ ...call, state: 'declined' }, ['state', 'ended_at']);
    await notifyCallEnded(call, 'declined');
    return { ok: true, state: 'declined', call };
  }
  // Still ringing for everyone else. Tell the decliner's own devices to stop
  // (FCM update scoped to them; the realtime change carries declined_user_id
  // so their other web devices converge too).
  await publishCallChange({ ...call, state: 'ringing' }, ['state', 'declined_user_id'], 'UPDATE', { declined_user_id: userId });
  await sendCallUpdateToUsers([userId], {
    call_id: call.id,
    conversation_id: call.conversation_id,
    action: 'declined',
  });
  return { ok: true, state: 'ringing', call, declinedOnly: true };
}

// actions: accept | decline | cancel | end | expire | join | leave
// `viaToken` marks the native (unauthenticated-session) path; membership is
// still enforced against the conversation.
export async function applyCallAction({ callId, userId, action }) {
  const call = await getCallSession(callId);
  if (!call) return { error: 'Call not found.', status: 404 };
  const members = await sessionMembers(call);
  if (!members.includes(userId)) return { error: 'You are not a member of this conversation.', status: 403 };
  const isCaller = call.caller_id === userId;

  // Lazy expiry: a ringing call past expires_at becomes missed.
  if (call.state === 'ringing' && call.expires_at && new Date(call.expires_at).getTime() < Date.now()) {
    await finalizeCall(call, 'missed');
    await publishCallChange({ ...call, state: 'missed' });
    await notifyCallEnded(call, 'missed');
    return { ok: true, state: 'missed', call };
  }

  if (TERMINAL_STATES.has(call.state) || call.state === 'ended') {
    return { ok: true, state: call.state, call, alreadyTerminal: true };
  }

  if (call.state === 'ringing') {
    if (action === 'accept' && !isCaller) {
      await pool.execute(
        "UPDATE call_sessions SET state = 'active', answered_at = UTC_TIMESTAMP(3) WHERE id = ? AND state = 'ringing'",
        [callId],
      );
      await joinParticipant(callId, userId);
      const updated = { ...call, state: 'active' };
      await publishCallChange(updated, ['state', 'answered_at']);
      await notifyCallEnded(call, 'answered');
      return { ok: true, state: 'active', call: updated };
    }
    if (action === 'decline' && !isCaller) {
      return declineRingingCall(call, members, userId);
    }
    if ((action === 'cancel' || action === 'end') && isCaller) {
      await finalizeCall(call, 'cancelled');
      await publishCallChange({ ...call, state: 'cancelled' }, ['state', 'ended_at']);
      await notifyCallEnded(call, 'cancelled');
      return { ok: true, state: 'cancelled', call };
    }
    if (action === 'expire') {
      // Ring timeout on either side: nobody answered → missed.
      await finalizeCall(call, 'missed');
      await publishCallChange({ ...call, state: 'missed' }, ['state', 'ended_at']);
      await notifyCallEnded(call, 'missed');
      return { ok: true, state: 'missed', call };
    }
    if (action === 'end' && !isCaller) {
      // Callee walking away from the incoming screen = decline.
      return declineRingingCall(call, members, userId);
    }
    return { error: 'Invalid action for the current call state.', status: 409, state: call.state };
  }

  // state === 'active'
  if (action === 'join' || action === 'accept') {
    await joinParticipant(callId, userId);
    return { ok: true, state: 'active', call };
  }
  if (action === 'leave' || action === 'end') {
    await leaveParticipant(callId, userId);
    // 1:1 hangup ends the call for everyone: the peer converges on the
    // 'ended' broadcast (and the FCM call_update) and disconnects its room,
    // instead of sitting alone in a still-'active' session until timeout.
    if (isDirectCall(call, members)) {
      await finalizeCall(call, 'completed');
      await publishCallChange({ ...call, state: 'ended' }, ['state', 'ended_at', 'duration_seconds']);
      await notifyCallEnded(call, 'ended');
      return { ok: true, state: 'ended', call };
    }
    const remaining = await activeParticipantCount(callId);
    if (remaining <= 0) {
      await finalizeCall(call, 'completed');
      await publishCallChange({ ...call, state: 'ended' }, ['state', 'ended_at', 'duration_seconds']);
      await notifyCallEnded(call, 'ended');
      return { ok: true, state: 'ended', call };
    }
    await publishCallChange(call, ['state']);
    return { ok: true, state: 'active', call, remaining };
  }
  return { error: 'Invalid action for the current call state.', status: 409, state: call.state };
}

// A client fetching a LiveKit token for a known call_id is joining the media
// room — record participation and treat a ringing call as answered (covers
// the accept→token race and multi-device joins).
export async function noteCallMediaJoin(callId, userId, conversationId) {
  const call = await getCallSession(callId);
  if (!call || TERMINAL_STATES.has(call.state)) return;
  if (conversationId && call.conversation_id !== conversationId) return;
  const members = await sessionMembers(call);
  if (!members.includes(userId)) return;
  await joinParticipant(callId, userId);
  if (call.state === 'ringing' && userId !== call.caller_id) {
    await pool.execute(
      "UPDATE call_sessions SET state = 'active', answered_at = UTC_TIMESTAMP(3) WHERE id = ? AND state = 'ringing'",
      [callId],
    );
    await publishCallChange({ ...call, state: 'active' }, ['state', 'answered_at']);
    await notifyCallEnded(call, 'answered');
  }
}

// LiveKit webhook hook: keep participants/session in sync with actual media
// presence so a crashed/killed client still ends the call correctly.
export async function syncCallFromLiveKit(roomName, eventName, userId) {
  try {
    const [rows] = await pool.execute(
      "SELECT * FROM call_sessions WHERE room = ? AND state IN ('ringing','active') ORDER BY rang_at DESC LIMIT 1",
      [roomName],
    );
    const call = rows[0];
    if (!call) return;
    if (!/^[0-9a-fA-F-]{36}$/.test(userId || '')) return;
    if (eventName === 'participant_joined') {
      await joinParticipant(call.id, userId);
      if (call.state === 'ringing' && userId !== call.caller_id) {
        await pool.execute(
          "UPDATE call_sessions SET state = 'active', answered_at = UTC_TIMESTAMP(3) WHERE id = ? AND state = 'ringing'",
          [call.id],
        );
        await publishCallChange({ ...call, state: 'active' }, ['state', 'answered_at']);
      }
    } else if (eventName === 'participant_left' || eventName === 'room_finished') {
      if (eventName === 'participant_left') await leaveParticipant(call.id, userId);
      const remaining = await activeParticipantCount(call.id);
      // 1:1: a party dropping out of the media room after answering has
      // hung up (or been killed) — end the call for the peer instead of
      // leaving them alone in an 'active' session. Group calls keep the
      // remaining<=0 rule below. Tradeoff: a transient media drop that
      // rejoins after this finalizes does NOT resume the old session —
      // the client must place a fresh call (same as a hangup).
      const direct = eventName === 'participant_left' && !!call.answered_at
        && isDirectCall(call, await sessionMembers(call).catch(() => []));
      if (eventName === 'room_finished' || remaining <= 0 || direct) {
        const outcome = call.answered_at ? 'completed' : 'missed';
        await finalizeCall(call, outcome);
        await publishCallChange({ ...call, state: outcome === 'completed' ? 'ended' : outcome }, ['state', 'ended_at']);
        await notifyCallEnded(call, outcome === 'completed' ? 'ended' : 'missed');
      } else {
        await publishCallChange(call, ['state']);
      }
    }
  } catch { void 0; }
}

export async function getActiveCallForConversation(conversationId, userId) {
  const [rows] = await pool.execute(
    `SELECT s.* FROM call_sessions s
     JOIN conversation_members m ON m.conversation_id = s.conversation_id AND m.user_id = ?
     WHERE s.conversation_id = ? AND s.state IN ('ringing','active')
     ORDER BY s.rang_at DESC LIMIT 1`,
    [userId, conversationId],
  );
  const call = rows[0];
  if (!call) return null;
  if (call.state === 'ringing' && call.expires_at && new Date(call.expires_at).getTime() < Date.now()) {
    await applyCallAction({ callId: call.id, userId: call.caller_id, action: 'expire' }).catch(() => {});
    return null;
  }
  // A direct (dm:) call whose media room is empty is dead even if the state
  // row never transitioned (hung-up or killed client, missed webhook). Finalize
  // it here so opening the DM does not resurrect CallView and the stuck active
  // row does not block starting a new call in that conversation.
  if (call.state === 'active') {
    const members = await sessionMembers(call);
    if (isDirectCall(call, members)) {
      const remaining = await activeParticipantCount(call.id);
      if (remaining <= 0) {
        const outcome = call.answered_at ? 'completed' : 'missed';
        await finalizeCall(call, outcome);
        await publishCallChange(
          { ...call, state: outcome === 'completed' ? 'ended' : outcome },
          ['state', 'ended_at'],
        );
        await notifyCallEnded(call, outcome === 'completed' ? 'ended' : 'missed');
        return null;
      }
    }
  }
  return call;
}

export async function getCallHistory(conversationId, userId, { before = null, limit = 50 } = {}) {
  const [member] = await pool.execute(
    'SELECT 1 AS ok FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
    [conversationId, userId],
  );
  if (!member.length) return { error: 'Not a member of this conversation.', status: 403 };
  const params = [conversationId];
  let sql = `SELECT h.*, p.display_name AS caller_name, p.username AS caller_username, p.avatar_url AS caller_avatar
             FROM call_history h JOIN profiles p ON p.id = h.caller_id
             WHERE h.conversation_id = ?`;
  if (before) { sql += ' AND h.rang_at < ?'; params.push(before); }
  sql += ' ORDER BY h.rang_at DESC LIMIT ?';
  params.push(Math.min(Math.max(limit, 1), 100));
  const [rows] = await pool.execute(sql, params);
  return { calls: rows };
}

// Latest call outcome per conversation for the caller AND for conversations
// where the user was called — powers missed-call badges in the conversation
// list without N+1 queries.
export async function getRecentCallOutcomes(userId) {
  const [rows] = await pool.execute(
    `SELECT h.conversation_id, h.outcome, h.video, h.rang_at, h.caller_id
     FROM call_history h
     JOIN conversation_members m ON m.conversation_id = h.conversation_id AND m.user_id = ?
     JOIN (
       SELECT conversation_id, MAX(rang_at) AS latest
       FROM call_history GROUP BY conversation_id
     ) latest ON latest.conversation_id = h.conversation_id AND latest.latest = h.rang_at
     ORDER BY h.rang_at DESC LIMIT 200`,
    [userId],
  ).catch(() => [[]]);
  return rows;
}
