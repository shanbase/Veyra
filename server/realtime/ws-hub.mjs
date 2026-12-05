import { WebSocketServer } from 'ws';
import { createClient } from 'redis';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { verifyWsTicket } from './ws-ticket.mjs';
import { pool } from '../core/db.mjs';
import { REALTIME_EVENTS_STREAM } from '../services/redis.mjs';

// Shared WebSocket realtime hub. The API publishes db-change events to the
// Redis stream `veyra:v1:realtime:events` (durable, consumer-group consumed —
// see websocket-relay.mjs) and the legacy pub/sub channel
// `veyra:realtime:events`; this hub consumes the stream as its primary path
// (events survive restarts) and also subscribes to pub/sub as a redundant
// path during rollout, deduplicating the overlap. Used by both the standalone
// Altare process (server/realtime/websocket-server.mjs) and the /ws endpoint on the
// Node API server (server/core/index.mjs). Vercel serverless functions cannot
// terminate WebSockets — clients there use Supabase Realtime instead.

// Consumer-group identity: one group per relay implementation so every relay
// type sees every event (groups distribute, they don't fan out).
const REALTIME_GROUP = 'veyra-hub';
const REALTIME_CONSUMER = process.env.REALTIME_CONSUMER_NAME || 'hub';
// Legacy pub/sub channel — still published by the API during rollout and kept
// as a redundant path (deduped below) so relays work regardless of which side
// deploys first, and so a failed XADD doesn't drop events.
const REDIS_CHANNEL = 'veyra:realtime:events';
const STALE_CLIENT_MS = 60_000;
const PRESENCE_STALE_MS = 90_000;
const REDIS_RETRY_MS = 30_000;
const STREAM_BLOCK_MS = 5000;
const AUTOCLAIM_EVERY = 12; // ~once a minute inside the read loop
// The same logical event can arrive twice within milliseconds (stream +
// pub/sub) or again minutes later (stream redelivery after a crash). Deduplicate
// on content — excluding the per-transport timestamp — for a short window.
const REALTIME_DEDUPE_MS = 5_000;

const clients = new Map(); // clientId -> { ws, userId, topics, presenceChannels, lastSeen }
const topicSubscribers = new Map(); // topic -> Set<clientId>
const presenceChannels = new Map(); // channel -> Map<clientId, {userId, state, lastSeen}>
// Positive conversation-membership cache for subscribe authorization —
// topics are HMAC'd so they can't be forged, but a member could share their
// topic name; the DB check keeps non-members out even then.
const convAuthCache = new Map(); // `${userId}:${convId}` -> allowed-until ms

let wss = null;
let redisSubscriber = null;
let redisStreamClient = null;
let redisConnectPromise = null;
let redisRetryTimer = null;
let cleanupTimer = null;
let redisWarned = false;

const seenRealtimeEvents = new Map(); // dedupeKey -> expiresAt ms

function realtimeDedupeKey(event) {
  const { topic, event: name, payload, recipients } = event || {};
  return `${topic}|${name}|${JSON.stringify(payload)}|${JSON.stringify(recipients)}`;
}

function handleRealtimeEvent(raw) {
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return;
  }
  const { type, topic, payload, recipients } = event || {};
  if (type !== 'db-change') return;

  const now = Date.now();
  const dedupeKey = realtimeDedupeKey(event);
  if ((seenRealtimeEvents.get(dedupeKey) || 0) > now) return;
  seenRealtimeEvents.set(dedupeKey, now + REALTIME_DEDUPE_MS);
  if (seenRealtimeEvents.size > 20000) {
    for (const [key, until] of seenRealtimeEvents) if (until <= now) seenRealtimeEvents.delete(key);
    if (seenRealtimeEvents.size > 20000) seenRealtimeEvents.clear();
  }

  const targetClients = new Set();
  if (topic) {
    const subscribers = topicSubscribers.get(topic);
    if (subscribers) for (const clientId of subscribers) targetClients.add(clientId);
  }
  if (Array.isArray(recipients)) {
    for (const userId of recipients) {
      for (const [clientId, client] of clients) {
        if (client.userId === userId) targetClients.add(clientId);
      }
    }
  }
  if (!targetClients.size) return;

  const message = JSON.stringify({ type: 'db-change', topic, payload, timestamp: Date.now() });
  for (const clientId of targetClients) {
    const client = clients.get(clientId);
    if (client && client.ws.readyState === 1) client.ws.send(message);
  }
}

// Stream entries carry `batch` = JSON array of the same event objects pub/sub
// delivers individually. Fan each out through the same handler.
function handleStreamFields(fields) {
  const flat = Array.isArray(fields) ? fields : [];
  const batchIndex = flat.indexOf('batch');
  if (batchIndex === -1) return;
  let events;
  try {
    events = JSON.parse(flat[batchIndex + 1] || '[]');
  } catch {
    return;
  }
  if (!Array.isArray(events)) return;
  for (const event of events) {
    try {
      handleRealtimeEvent(JSON.stringify(event));
    } catch (error) {
      console.error('Realtime stream event failed:', error?.message || error);
    }
  }
}

async function processStreamEntries(redis, result) {
  if (!Array.isArray(result)) return;
  const acks = [];
  for (const [, entries] of result) {
    if (!Array.isArray(entries)) continue;
    for (const [id, fields] of entries) {
      try {
        handleStreamFields(fields);
      } catch (error) {
        console.error('Realtime stream event failed:', error?.message || error);
      } finally {
        // Ack even on fan-out failure: a poison entry must not redeliver
        // forever, and WS sends are best-effort by design. Awaited so the
        // next pending ('0') read can't redeliver the same entry.
        acks.push(redis?.xAck(REALTIME_EVENTS_STREAM, REALTIME_GROUP, id).catch(() => {}) || Promise.resolve());
      }
    }
  }
  await Promise.all(acks);
}

// Reclaims entries left pending by a dead consumer name (deploys that changed
// REALTIME_CONSUMER_NAME, crashed mid-batch). No-op on Redis builds without
// XAUTOCLAIM.
async function autoClaimPending(redis) {
  try {
    const result = await redis.sendCommand([
      'XAUTOCLAIM', REALTIME_EVENTS_STREAM, REALTIME_GROUP, REALTIME_CONSUMER,
      '60000', '0-0', 'COUNT', '100',
    ]);
    const entries = Array.isArray(result) ? result[1] : null;
    if (Array.isArray(entries)) {
      for (const [id, fields] of entries) {
        try {
          handleStreamFields(fields);
        } finally {
          await redis.xAck(REALTIME_EVENTS_STREAM, REALTIME_GROUP, id).catch(() => {});
        }
      }
    }
  } catch {
    // XAUTOCLAIM unavailable or transient — the '0' pending drain still covers
    // restarts under the same consumer name.
  }
}

async function consumeRealtimeStream(redis) {
  // Create the group once; BUSYGROUP means it already exists.
  try {
    await redis.sendCommand(['XGROUP', 'CREATE', REALTIME_EVENTS_STREAM, REALTIME_GROUP, '$', 'MKSTREAM']);
  } catch (error) {
    if (!/BUSYGROUP/i.test(String(error?.message || error))) throw error;
  }

  let iterations = 0;
  for (;;) {
    // Pending entries first (delivered to this consumer but unacked — e.g.
    // left behind by a previous process under the same consumer name).
    const pending = await redis.sendCommand([
      'XREADGROUP', 'GROUP', REALTIME_GROUP, REALTIME_CONSUMER,
      'COUNT', '200', 'STREAMS', REALTIME_EVENTS_STREAM, '0',
    ]);
    await processStreamEntries(redis, pending);

    const fresh = await redis.sendCommand([
      'XREADGROUP', 'GROUP', REALTIME_GROUP, REALTIME_CONSUMER,
      'COUNT', '100', 'BLOCK', String(STREAM_BLOCK_MS), 'STREAMS', REALTIME_EVENTS_STREAM, '>',
    ]);
    await processStreamEntries(redis, fresh);

    iterations += 1;
    if (iterations % AUTOCLAIM_EVERY === 0) await autoClaimPending(redis);
  }
}

async function connectRedis() {
  const url = String(process.env.REDIS_URL || '').trim();
  if (!url) {
    if (!redisWarned) {
      console.warn('REDIS_URL not set — realtime relay will not receive events');
      redisWarned = true;
    }
    return;
  }
  if (redisSubscriber || redisStreamClient) return;
  if (redisConnectPromise) return redisConnectPromise;
  redisConnectPromise = (async () => {
    const scheduleRetry = () => {
      if (!redisRetryTimer) {
        redisRetryTimer = setTimeout(() => { redisRetryTimer = null; void connectRedis(); }, REDIS_RETRY_MS);
        redisRetryTimer.unref?.();
      }
    };
    try {
      // Two connections: a subscribed client can only issue pub/sub commands,
      // so the durable-stream consumer (XREADGROUP/XACK) needs its own client.
      const streamClient = createClient({ url });
      streamClient.on('error', (error) => console.error('Realtime Redis stream error:', error?.message || error));
      await streamClient.connect();
      redisStreamClient = streamClient;
      console.log(`Realtime relay consuming stream ${REALTIME_EVENTS_STREAM} (group ${REALTIME_GROUP})`);
      // The consume loop runs until the client dies; on failure we fall
      // through to the retry timer below.
      void consumeRealtimeStream(streamClient).catch(async (error) => {
        console.error('Realtime stream consumer stopped:', error?.message || error);
        if (redisStreamClient === streamClient) {
          redisStreamClient = null;
          await streamClient.quit().catch(() => {});
        }
        scheduleRetry();
      });

      try {
        const subscriber = createClient({ url });
        subscriber.on('error', (error) => console.error('Realtime Redis subscriber error:', error?.message || error));
        await subscriber.connect();
        redisSubscriber = subscriber;
        await subscriber.subscribe(REDIS_CHANNEL, handleRealtimeEvent);
        console.log(`Realtime relay also subscribed to legacy channel ${REDIS_CHANNEL}`);
      } catch (error) {
        // Pub/sub is the redundant path — the stream still delivers.
        console.error('Realtime relay pub/sub subscribe failed:', error?.message || error);
        if (redisSubscriber) { await redisSubscriber.quit().catch(() => {}); redisSubscriber = null; }
      }
    } catch (error) {
      console.error('Realtime relay failed to connect to Redis:', error?.message || error);
      // Retry later — Redis may come up after boot or after a provider restart.
      scheduleRetry();
    }
  })().finally(() => { redisConnectPromise = null; });
  return redisConnectPromise;
}

function handleClientMessage(clientId, client, message) {
  switch (message?.type) {
    case 'subscribe':
      if (typeof message.topic === 'string' && message.topic) {
        void authorizeTopic(client, message.topic, message.conversation_id)
          .then((allowed) => {
            if (allowed) subscribeToTopic(clientId, client, message.topic);
          })
          .catch(() => {});
      }
      break;
    case 'unsubscribe':
      if (typeof message.topic === 'string' && message.topic) unsubscribeFromTopic(clientId, client, message.topic);
      break;
    case 'ping':
      if (client.ws.readyState === 1) client.ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
      break;
    case 'presence-join':
      presenceJoin(clientId, client, message.channel, message.state);
      break;
    case 'presence-update':
      presenceUpdate(clientId, client, message.channel, message.state);
      break;
    case 'presence-leave':
      presenceLeave(clientId, message.channel);
      break;
    case 'broadcast':
      handleBroadcast(clientId, message);
      break;
    default:
      break;
  }
}

// Presence mirrors the shanbase/postgresql relay protocol: each channel maps
// clientId -> {userId, state, lastSeen}; joins/updates/leaves broadcast a full
// presence-sync to every member. Entries expire when the client goes silent
// (mobile WebViews throttle timers hard, so don't trust the socket alone).
function broadcastPresenceSync(channel) {
  const entries = presenceChannels.get(channel);
  if (!entries) return;
  const presences = [];
  for (const [cid, entry] of entries) {
    presences.push({ clientId: cid, user_id: entry.userId, ...entry.state });
  }
  const message = JSON.stringify({ type: 'presence-sync', channel, presences, timestamp: Date.now() });
  for (const cid of entries.keys()) {
    const client = clients.get(cid);
    if (client && client.ws.readyState === 1) client.ws.send(message);
  }
}

function presenceJoin(clientId, client, channel, state) {
  if (typeof channel !== 'string' || !channel || channel.length > 200) return;
  if (!presenceChannels.has(channel)) presenceChannels.set(channel, new Map());
  presenceChannels.get(channel).set(clientId, {
    userId: client.userId,
    state: state && typeof state === 'object' ? state : {},
    lastSeen: client.lastSeen,
  });
  broadcastPresenceSync(channel);
}

function presenceUpdate(clientId, client, channel, state) {
  const entries = presenceChannels.get(channel);
  const entry = entries?.get(clientId);
  if (!entry) { presenceJoin(clientId, client, channel, state); return; }
  entry.state = state && typeof state === 'object' ? state : entry.state;
  entry.lastSeen = client.lastSeen;
  broadcastPresenceSync(channel);
}

function presenceLeave(clientId, channel) {
  const entries = presenceChannels.get(channel);
  if (!entries) return;
  entries.delete(clientId);
  if (!entries.size) presenceChannels.delete(channel);
  else broadcastPresenceSync(channel);
}

function handleBroadcast(clientId, message) {
  const { topic, event, payload } = message || {};
  if (typeof topic !== 'string' || !topic || typeof event !== 'string' || !event) return;
  const subscribers = topicSubscribers.get(topic);
  if (!subscribers?.size) return;
  const out = JSON.stringify({ type: 'broadcast', topic, event, payload, timestamp: Date.now() });
  for (const cid of subscribers) {
    const client = clients.get(cid);
    if (client && client.ws.readyState === 1) client.ws.send(out);
  }
}

// Topic names are HMACs of ids keyed by SUPABASE_SERVICE_ROLE_KEY — mirror
// mariaDbRealtimeTopic/mariaDbConversationTopic in realtime.mjs so the hub can
// verify a claimed topic actually belongs to this connection's user/conversation.
function topicKey() {
  return String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

function userTopicFor(userId) {
  const key = topicKey();
  if (!key || !userId) return null;
  const digest = createHmac('sha256', key).update(`veyra-user:${userId}`).digest('base64url').slice(0, 32);
  return `veyra-user-${digest}`;
}

function convTopicFor(conversationId) {
  const key = topicKey();
  if (!key || !conversationId) return null;
  const digest = createHmac('sha256', key).update(`veyra-conv:${conversationId}`).digest('base64url').slice(0, 32);
  return `veyra-conv-${digest}`;
}

// Subscribe authorization. Topics are unguessable capability strings, but a
// member could still hand their conversation topic to a non-member — verify
// ownership where we can:
//   veyra-public-mariadb / wsb:* — public or presence-scoped, any ticketed user
//   veyra-user-<hmac>            — must be THIS user's own topic
//   veyra-conv-<hmac>            — must match the claimed conversation_id AND
//                                  the user must be a conversation member
async function authorizeTopic(client, topic, conversationId) {
  if (typeof topic !== 'string' || !topic || topic.length > 200 || !client.userId) return false;
  if (topic === 'veyra-public-mariadb' || topic.startsWith('wsb:')) return true;
  if (topic.startsWith('veyra-user-')) return topic === userTopicFor(client.userId);
  if (topic.startsWith('veyra-conv-')) {
    const convId = typeof conversationId === 'string' ? conversationId : '';
    if (!convId || convTopicFor(convId) !== topic) return false;
    const cacheKey = `${client.userId}:${convId}`;
    const until = convAuthCache.get(cacheKey);
    if (until && until > Date.now()) return true;
    try {
      const [rows] = await pool.execute(
        'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
        [convId, client.userId],
      );
      if (!rows.length) return false;
      if (convAuthCache.size > 10000) convAuthCache.clear();
      convAuthCache.set(cacheKey, Date.now() + 60_000);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function subscribeToTopic(clientId, client, topic) {
  client.topics.add(topic);
  if (!topicSubscribers.has(topic)) topicSubscribers.set(topic, new Set());
  topicSubscribers.get(topic).add(clientId);
  if (client.ws.readyState === 1) {
    client.ws.send(JSON.stringify({ type: 'subscribed', topic, timestamp: Date.now() }));
  }
}

function unsubscribeFromTopic(clientId, client, topic) {
  client.topics.delete(topic);
  const subscribers = topicSubscribers.get(topic);
  if (subscribers) {
    subscribers.delete(clientId);
    if (!subscribers.size) topicSubscribers.delete(topic);
  }
  if (client.ws.readyState === 1) {
    client.ws.send(JSON.stringify({ type: 'unsubscribed', topic, timestamp: Date.now() }));
  }
}

function handleClientDisconnect(clientId, client) {
  for (const topic of client.topics) {
    const subscribers = topicSubscribers.get(topic);
    if (subscribers) {
      subscribers.delete(clientId);
      if (!subscribers.size) topicSubscribers.delete(topic);
    }
  }
  const touchedChannels = new Set();
  for (const [channel, entries] of presenceChannels) {
    if (entries.delete(clientId)) touchedChannels.add(channel);
    if (!entries.size) presenceChannels.delete(channel);
  }
  clients.delete(clientId);
  for (const channel of touchedChannels) broadcastPresenceSync(channel);
}

function onConnection(ws, req) {
  const clientId = randomUUID();
  const client = {
    ws,
    // Identity comes from the verified ticket (set during upgrade), never
    // from a self-asserted query param.
    userId: req.wsUserId || null,
    topics: new Set(),
    lastSeen: Date.now(),
  };
  clients.set(clientId, client);

  ws.on('message', (data) => {
    client.lastSeen = Date.now();
    try {
      handleClientMessage(clientId, client, JSON.parse(data.toString()));
    } catch (error) {
      console.error('Error parsing realtime client message:', error?.message || error);
    }
  });
  ws.on('close', () => handleClientDisconnect(clientId, client));
  ws.on('error', () => handleClientDisconnect(clientId, client));

  ws.send(JSON.stringify({ type: 'connected', clientId, timestamp: Date.now() }));
}

// Attaches the /ws (or custom path) WebSocket endpoint to an existing HTTP
// server. Returns the WebSocketServer for callers that need it.
export function attachRealtimeWebSocket(server, { path = '/ws' } = {}) {
  // wss is shared across attach calls (e.g. index.mjs listen retries create a
  // new http.Server each attempt) but every server gets its own upgrade hook.
  if (!wss) {
    wss = new WebSocketServer({ noServer: true });
    wss.on('connection', onConnection);
  }

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host}`);
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== path) {
      socket.destroy();
      return;
    }
    // Per-user ticket minted by GET /api/realtime/ws-ticket. Without a valid
    // ticket there is no way to prove identity, so the socket is rejected —
    // clients fall back to Supabase Realtime automatically.
    const userId = verifyWsTicket(url.searchParams.get('ticket'));
    if (!userId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    req.wsUserId = userId;
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  if (!cleanupTimer) {
    cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [clientId, client] of clients) {
        if (now - client.lastSeen > STALE_CLIENT_MS) {
          handleClientDisconnect(clientId, client);
          client.ws.terminate();
        }
      }
      // Expire silent presence entries (throttled timers on mobile WebViews
      // can stop pings while the socket stays open).
      const staleChannels = new Set();
      for (const [channel, entries] of presenceChannels) {
        for (const [cid, entry] of entries) {
          const client = clients.get(cid);
          if (!client || now - client.lastSeen > PRESENCE_STALE_MS) {
            entries.delete(cid);
            staleChannels.add(channel);
          }
        }
        if (!entries.size) presenceChannels.delete(channel);
      }
      for (const channel of staleChannels) broadcastPresenceSync(channel);
    }, 30_000);
    cleanupTimer.unref?.();
  }

  void connectRedis();
  return wss;
}

export function realtimeHubStats() {
  return { connections: clients.size, topics: topicSubscribers.size };
}

export async function closeRealtimeHub() {
  if (cleanupTimer) { clearInterval(cleanupTimer); cleanupTimer = null; }
  if (redisRetryTimer) { clearTimeout(redisRetryTimer); redisRetryTimer = null; }
  if (redisSubscriber) {
    const subscriber = redisSubscriber;
    redisSubscriber = null;
    await subscriber.quit().catch(() => {});
  }
  if (redisStreamClient) {
    const streamClient = redisStreamClient;
    redisStreamClient = null;
    await streamClient.quit().catch(() => {});
  }
  if (wss) {
    for (const client of clients.values()) client.ws.close(1001, 'Server shutting down');
    clients.clear();
    topicSubscribers.clear();
    presenceChannels.clear();
    await new Promise((resolve) => wss.close(resolve));
    wss = null;
  }
}
