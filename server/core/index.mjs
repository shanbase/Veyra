import express from 'express';
import { fileURLToPath } from 'node:url';
import { pool } from './db.mjs';
import { createApp } from './app.mjs';
import { closeRedis } from '../services/redis.mjs';
import { WebSocketServer } from 'ws';

const isProduction = process.env.NODE_ENV === 'production';
// Altare/other PaaS inject PORT automatically; 3001 is the local default.
const port = Number(process.env.PORT || process.env.APP_PORT || 3001);

// Startup diagnostics — env VALUES are never logged, only presence, so the
// deploy console shows what is configured without leaking secrets.
console.log('Veyra starting:', JSON.stringify({
  node: process.version,
  nodeEnv: process.env.NODE_ENV || '(unset)',
  port,
  useMariadb: process.env.USE_MARIADB ?? '(default true)',
  hasMariadbConfig: Boolean(process.env.MARIADB_USER && process.env.MARIADB_DATABASE),
  hasPostgresConfig: Boolean(process.env.POSTGRES_USER && process.env.POSTGRES_DATABASE),
  hasSupabaseUrl: Boolean(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL),
  hasServiceKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
  hasEncryptionKey: Boolean(process.env.MESSAGE_ENCRYPTION_KEY),
  hasAppUrl: Boolean(process.env.APP_URL),
}));

let app;
try {
  app = createApp();
} catch (error) {
  console.error('Veyra failed to initialize:', error);
  process.exit(1);
}

if (isProduction) {
  const distPath = fileURLToPath(new URL('../dist', import.meta.url));
  const indexPath = fileURLToPath(new URL('../dist/index.html', import.meta.url));

  app.use(express.static(distPath));

  app.get(/.*/, (_req, res) => {
    res.sendFile(indexPath);
  });
}

// This file is only the standalone/self-hosted entrypoint — Vercel uses
// server/core/vercel-handler.mjs instead, so it always listens. Binding 0.0.0.0 is
// required on container platforms (Altare allocates the port, not the host).
// On EADDRINUSE the previous deploy's process can briefly outlive its
// SIGTERM, so retry for ~60 s before giving up — exiting immediately raced
// the platform's process teardown and failed otherwise-healthy deploys.
// Other listen errors still exit at once.
const LISTEN_RETRY_MS = 2000;
const LISTEN_RETRY_LIMIT = 30;
let listenAttempts = 0;
let server;

function listen() {
  server = app.listen(port, '0.0.0.0');

  // WebSocket server for realtime fallback on /ws path
  const wss = new WebSocketServer({ noServer: true });
  
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  // Handle WebSocket connections on /ws path
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const token = url.searchParams.get('token');
    const userId = url.searchParams.get('user_id');

    console.log(`WebSocket client connected on /ws: user ${userId || 'anonymous'}`);

    ws.on('message', (data) => {
      try {
        const message = JSON.parse(data.toString());
        // Handle subscribe/unsubscribe/ping messages
        if (message.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        }
      } catch (error) {
        console.error('Error parsing WebSocket message:', error);
      }
    });

    ws.on('close', () => {
      console.log(`WebSocket client disconnected: user ${userId || 'anonymous'}`);
    });

    ws.on('error', (error) => {
      console.error('WebSocket error:', error);
    });

    // Send welcome message
    ws.send(JSON.stringify({
      type: 'connected',
      timestamp: Date.now(),
    }));
  });

  server.once('listening', () => {
    console.log(`Veyra API listening on 0.0.0.0:${port}.`);
    console.log(`WebSocket fallback available on ws://0.0.0.0:${port}/ws`);
  });

  server.on('error', (error) => {
    if (error?.code === 'EADDRINUSE' && listenAttempts < LISTEN_RETRY_LIMIT) {
      listenAttempts += 1;
      console.warn(`Port ${port} still in use (attempt ${listenAttempts}/${LISTEN_RETRY_LIMIT}); retrying in ${LISTEN_RETRY_MS / 1000}s.`);
      setTimeout(listen, LISTEN_RETRY_MS).unref?.();
      return;
    }
    console.error('Veyra API failed to listen:', error);
    process.exit(1);
  });
}

listen();

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (server?.listening) server.close();
    await Promise.allSettled([pool.end(), closeRedis()]);
    process.exit(0);
  });
}

export default app;
