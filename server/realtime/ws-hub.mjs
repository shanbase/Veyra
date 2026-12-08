import { WebSocketServer } from 'ws';
import { createClient } from 'redis';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { verifyWsTicket } from './ws-ticket.mjs';
import { pool } from '../core/db.mjs';
import { REALTIME_EVENTS_STREAM } from '../services/redis.mjs';

const REALTIME_GROUP = 'veyra-hub';
const REALTIME_CONSUMER = process.env.REALTIME_CONSUMER_NAME || 'hub';
const REDIS_CHANNEL = 'veyra:realtime:events';
const STALE_CLIENT_MS = 60_000;
const PRESENCE_STALE_MS = 90_000;
const REDIS_RETRY_MS = 30_000;
const STREAM_BLOCK_MS = 5000;
const AUTOCLAIM_EVERY = 12;
const REALTIME_DEDUPE_MS = 5_000;

const clients = new Map();
const topicSubscribers = new Map();
const presenceChannels = new Map();
const convAuthCache = new Map();

let wss = null;
let redisSubscriber = null;
let redisStreamClient = null;
let redisConnectPromise = null;
let redisRetryTimer = null;
let cleanupTimer = null;
let redisWarned = false;

const seenRealtimeEvents = new Map();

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
        acks.push(redis?.xAck(REALTIME_EVENTS_STREAM, REALTIME_GROUP, id).catch(() => {}) || Promise.resolve());
      }
    }
  }
  await Promise.all(acks);
}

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
  }
}

async function consumeRealtimeStream(redis) {
  try {
    await redis.sendCommand(['XGROUP', 'CREATE', REALTIME_EVENTS_STREAM, REALTIME_GROUP, '$', 'MKSTREAM']);
  } catch (error) {
    if (!/BUSYGROUP/i.test(String(error?.message || error))) throw error;
  }

  let iterations = 0;
  for (;;) {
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
      const streamClient = createClient({ url });
      streamClient.on('error', (error) => console.error('Realtime Redis stream error:', error?.message || error));
      await streamClient.connect();
      redisStreamClient = streamClient;
      console.log(`Realtime relay consuming stream ${REALTIME_EVENTS_STREAM} (group ${REALTIME_GROUP})`);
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
        console.error('Realtime relay pub/sub subscribe failed:', error?.message || error);
        if (redisSubscriber) { await redisSubscriber.quit().catch(() => {}); redisSubscriber = null; }
      }
    } catch (error) {
      console.error('Realtime relay failed to connect to Redis:', error?.message || error);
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

export function attachRealtimeWebSocket(server, { path = '/ws' } = {}) {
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
