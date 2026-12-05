import { WebSocketServer } from 'ws';
import { createClient } from 'redis';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { verifyWsTicket } from './ws-ticket.mjs';
import { pool } from '../core/db.mjs';

// Shared WebSocket realtime hub. The API publishes db-change events to the
// Redis channel `veyra:realtime:events` (see websocket-relay.mjs); this hub
// fans them out to connected clients by topic. Used by both the standalone
// Altare process (server/realtime/websocket-server.mjs) and the /ws endpoint on the
// Node API server (server/core/index.mjs). Vercel serverless functions cannot
// terminate WebSockets — clients there use Supabase Realtime instead.

const REDIS_CHANNEL = 'veyra:realtime:events';
const STALE_CLIENT_MS = 60_000;
const REDIS_RETRY_MS = 30_000;

const clients = new Map(); // clientId -> { ws, userId, topics, lastSeen }
const topicSubscribers = new Map(); // topic -> Set<clientId>
// Positive conversation-membership cache for subscribe authorization —
// topics are HMAC'd so they can't be forged, but a member could share their
// topic name; the DB check keeps non-members out even then.
const convAuthCache = new Map(); // `${userId}:${convId}` -> allowed-until ms

let wss = null;
let redisSubscriber = null;
let redisConnectPromise = null;
let redisRetryTimer = null;
let cleanupTimer = null;
let redisWarned = false;

function handleRealtimeEvent(raw) {
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return;
  }
  const { type, topic, payload, recipients } = event || {};
  if (type !== 'db-change') return;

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

async function connectRedis() {
  const url = String(process.env.REDIS_URL || '').trim();
  if (!url) {
    if (!redisWarned) {
      console.warn('REDIS_URL not set — realtime relay will not receive events');
      redisWarned = true;
    }
    return;
  }
  if (redisSubscriber) return;
  if (redisConnectPromise) return redisConnectPromise;
  redisConnectPromise = (async () => {
    try {
      const subscriber = createClient({ url });
      subscriber.on('error', (error) => console.error('Realtime Redis subscriber error:', error?.message || error));
      await subscriber.connect();
      await subscriber.subscribe(REDIS_CHANNEL, handleRealtimeEvent);
      redisSubscriber = subscriber;
      console.log(`Realtime relay subscribed to Redis channel: ${REDIS_CHANNEL}`);
    } catch (error) {
      console.error('Realtime relay failed to subscribe to Redis:', error?.message || error);
      // Retry later — Redis may come up after boot or after a provider restart.
      if (!redisRetryTimer) {
        redisRetryTimer = setTimeout(() => { redisRetryTimer = null; void connectRedis(); }, REDIS_RETRY_MS);
        redisRetryTimer.unref?.();
      }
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
    default:
      break;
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
  clients.delete(clientId);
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
  if (wss) {
    for (const client of clients.values()) client.ws.close(1001, 'Server shutting down');
    clients.clear();
    topicSubscribers.clear();
    await new Promise((resolve) => wss.close(resolve));
    wss = null;
  }
}
