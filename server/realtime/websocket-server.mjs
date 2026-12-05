import { createServer } from 'node:http';
import { attachRealtimeWebSocket, closeRealtimeHub, realtimeHubStats } from './ws-hub.mjs';

// Standalone realtime WebSocket server for Altare Processes deployment
// (Procfile `realtime:` line / `npm run realtime`). The API publishes db-change
// events to Redis (veyra:realtime:events); this process fans them out to
// subscribed clients. Point clients at it with VITE_REALTIME_WS_URL — it can
// run on a different host/port than the API. Requires REDIS_URL; clients
// authenticate with short-lived tickets minted by GET /api/realtime/ws-ticket
// (HMAC secret: WS_TICKET_SECRET, falling back to REALTIME_SECRET, then
// SUPABASE_SERVICE_ROLE_KEY — all three must match the API's env).

const PORT = Number(process.env.REALTIME_PORT || 25397);

const server = createServer((req, res) => {
  if (req.url === '/health') {
    const stats = realtimeHubStats();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, ...stats, uptime: process.uptime() }));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
});

attachRealtimeWebSocket(server);

async function shutdown() {
  console.log('Shutting down realtime server...');
  await closeRealtimeHub().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Realtime WebSocket server listening on port ${PORT}`);
  console.log(`WebSocket endpoint: ws://0.0.0.0:${PORT}/ws`);
  console.log(`Health check: http://0.0.0.0:${PORT}/health`);
});
