import { createClient } from 'redis';

const REDIS_URL = process.env.REDIS_URL;
const REDIS_CHANNEL = 'veyra:realtime:events';

let redisPublisher = null;
let connected = false;
let warnedMissingConfig = false;

async function connectRedis() {
  if (!REDIS_URL) {
    if (!warnedMissingConfig) {
      console.warn('REDIS_URL not set, realtime relay will not publish events');
      warnedMissingConfig = true;
    }
    return false;
  }

  if (connected && redisPublisher) return true;

  try {
    redisPublisher = createClient({ url: REDIS_URL });
    redisPublisher.on('error', (err) => {
      console.error('Redis publisher error:', err);
      connected = false;
    });
    await redisPublisher.connect();
    connected = true;
    console.log('Realtime relay connected to Redis');
    return true;
  } catch (error) {
    console.error('Failed to connect realtime relay to Redis:', error);
    connected = false;
    return false;
  }
}

export async function publishRealtimeEvent(event) {
  if (!await connectRedis()) return false;

  try {
    const message = JSON.stringify({
      type: 'db-change',
      ...event,
      timestamp: Date.now(),
    });

    await redisPublisher.publish(REDIS_CHANNEL, message);
    return true;
  } catch (error) {
    console.error('Failed to publish realtime event:', error);
    connected = false;
    return false;
  }
}

export async function publishRealtimeEvents(events) {
  if (!events.length) return true;
  if (!await connectRedis()) return false;

  try {
    const pipeline = redisPublisher.multi();
    for (const event of events) {
      const message = JSON.stringify({
        type: 'db-change',
        ...event,
        timestamp: Date.now(),
      });
      pipeline.publish(REDIS_CHANNEL, message);
    }
    await pipeline.exec();
    return true;
  } catch (error) {
    console.error('Failed to publish realtime events:', error);
    connected = false;
    return false;
  }
}

export async function closeRealtimeRelay() {
  if (redisPublisher) {
    await redisPublisher.quit();
    redisPublisher = null;
    connected = false;
  }
}
