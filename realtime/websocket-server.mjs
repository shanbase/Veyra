import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { createClient } from 'redis';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.REALTIME_PORT || 25397);
const REDIS_URL = process.env.REDIS_URL;
const REALTIME_SECRET = process.env.REALTIME_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;

// Redis channel for realtime events
const REDIS_CHANNEL = 'veyra:realtime:events';

// Connection tracking
const clients = new Map(); // clientId -> { ws, userId, topics, lastSeen }
const topicSubscribers = new Map(); // topic -> Set<clientId>

// Create HTTP server for health checks
const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      connections: clients.size,
      topics: topicSubscribers.size,
      uptime: process.uptime(),
    }));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

// Create WebSocket server
const wss = new WebSocketServer({ server });

// Redis client for pub/sub
let redisSubscriber = null;
let redisPublisher = null;

async function connectRedis() {
  if (!REDIS_URL) {
    console.warn('REDIS_URL not set, realtime server will not receive events');
    return;
  }

  try {
    // Subscriber for receiving events from API
    redisSubscriber = createClient({ url: REDIS_URL });
    redisSubscriber.on('error', (err) => console.error('Redis subscriber error:', err));
    await redisSubscriber.connect();
    await redisSubscriber.subscribe(REDIS_CHANNEL, (message) => {
      handleRealtimeEvent(message);
    });
    console.log(`Subscribed to Redis channel: ${REDIS_CHANNEL}`);

    // Publisher for broadcasting to other instances (if needed)
    redisPublisher = createClient({ url: REDIS_URL });
    redisPublisher.on('error', (err) => console.error('Redis publisher error:', err));
    await redisPublisher.connect();
  } catch (error) {
    console.error('Failed to connect to Redis:', error);
  }
}

function handleRealtimeEvent(message) {
  try {
    const event = JSON.parse(message);
    const { type, topic, payload, recipients } = event;

    if (type !== 'db-change') return;

    // Determine which clients should receive this event
    const targetClients = new Set();

    if (topic) {
      // Topic-based broadcast
      const subscribers = topicSubscribers.get(topic);
      if (subscribers) {
        for (const clientId of subscribers) {
          targetClients.add(clientId);
        }
      }
    }

    if (recipients && Array.isArray(recipients)) {
      // User-specific broadcast
      for (const userId of recipients) {
        for (const [clientId, client] of clients) {
          if (client.userId === userId) {
            targetClients.add(clientId);
          }
        }
      }
    }

    // Send to all target clients
    const messageStr = JSON.stringify({
      type: 'db-change',
      topic,
      payload,
      timestamp: Date.now(),
    });

    for (const clientId of targetClients) {
      const client = clients.get(clientId);
      if (client && client.ws.readyState === 1) { // WebSocket.OPEN
        client.ws.send(messageStr);
      }
    }
  } catch (error) {
    console.error('Error handling realtime event:', error);
  }
}

// WebSocket connection handling
wss.on('connection', (ws, req) => {
  const clientId = randomUUID();
  const url = new URL(req.url, `http://${req.headers.host}`);
  const token = url.searchParams.get('token');
  const userId = url.searchParams.get('user_id');

  // Validate token if REALTIME_SECRET is set
  if (REALTIME_SECRET && token !== REALTIME_SECRET) {
    ws.close(4001, 'Invalid token');
    return;
  }

  const client = {
    ws,
    userId: userId || null,
    topics: new Set(),
    lastSeen: Date.now(),
  };

  clients.set(clientId, client);

  console.log(`Client connected: ${clientId}, user: ${userId || 'anonymous'}`);

  // Handle messages from client
  ws.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      handleClientMessage(clientId, client, message);
    } catch (error) {
      console.error('Error parsing client message:', error);
    }
  });

  // Handle client disconnect
  ws.on('close', () => {
    handleClientDisconnect(clientId, client);
  });

  ws.on('error', (error) => {
    console.error(`WebSocket error for client ${clientId}:`, error);
    handleClientDisconnect(clientId, client);
  });

  // Send welcome message
  ws.send(JSON.stringify({
    type: 'connected',
    clientId,
    timestamp: Date.now(),
  }));
});

function handleClientMessage(clientId, client, message) {
  const { type, topic, action } = message;

  switch (type) {
    case 'subscribe':
      if (topic) {
        subscribeToTopic(clientId, client, topic);
      }
      break;

    case 'unsubscribe':
      if (topic) {
        unsubscribeFromTopic(clientId, client, topic);
      }
      break;

    case 'ping':
      client.ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
      break;

    default:
      console.warn(`Unknown message type from client ${clientId}:`, type);
  }
}

function subscribeToTopic(clientId, client, topic) {
  client.topics.add(topic);

  if (!topicSubscribers.has(topic)) {
    topicSubscribers.set(topic, new Set());
  }
  topicSubscribers.get(topic).add(clientId);

  console.log(`Client ${clientId} subscribed to topic: ${topic}`);

  // Send confirmation
  client.ws.send(JSON.stringify({
    type: 'subscribed',
    topic,
    timestamp: Date.now(),
  }));
}

function unsubscribeFromTopic(clientId, client, topic) {
  client.topics.delete(topic);

  const subscribers = topicSubscribers.get(topic);
  if (subscribers) {
    subscribers.delete(clientId);
    if (subscribers.size === 0) {
      topicSubscribers.delete(topic);
    }
  }

  console.log(`Client ${clientId} unsubscribed from topic: ${topic}`);

  // Send confirmation
  client.ws.send(JSON.stringify({
    type: 'unsubscribed',
    topic,
    timestamp: Date.now(),
  }));
}

function handleClientDisconnect(clientId, client) {
  // Remove from all topics
  for (const topic of client.topics) {
    const subscribers = topicSubscribers.get(topic);
    if (subscribers) {
      subscribers.delete(clientId);
      if (subscribers.size === 0) {
        topicSubscribers.delete(topic);
      }
    }
  }

  clients.delete(clientId);
  console.log(`Client disconnected: ${clientId}`);
}

// Cleanup stale connections every 30 seconds
setInterval(() => {
  const now = Date.now();
  const timeout = 60000; // 60 seconds

  for (const [clientId, client] of clients) {
    if (now - client.lastSeen > timeout) {
      console.log(`Removing stale client: ${clientId}`);
      client.ws.terminate();
      handleClientDisconnect(clientId, client);
    }
  }
}, 30000);

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('Shutting down realtime server...');

  // Close all WebSocket connections
  for (const [clientId, client] of clients) {
    client.ws.close(1001, 'Server shutting down');
  }

  // Close Redis connections
  if (redisSubscriber) await redisSubscriber.quit();
  if (redisPublisher) await redisPublisher.quit();

  // Close HTTP server
  server.close(() => {
    console.log('Realtime server closed');
    process.exit(0);
  });
});

process.on('SIGTERM', async () => {
  console.log('Received SIGTERM, shutting down...');
  process.emit('SIGINT');
});

// Start server
async function start() {
  await connectRedis();

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Realtime WebSocket server listening on port ${PORT}`);
    console.log(`Health check: http://0.0.0.0:${PORT}/health`);
  });
}

start().catch((error) => {
  console.error('Failed to start realtime server:', error);
  process.exit(1);
});
