import { createServer } from 'node:http';
import { attachRealtimeWebSocket, closeRealtimeHub, realtimeHubStats } from './ws-hub.mjs';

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
