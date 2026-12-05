// Realtime façade over the Veyra API (PostgreSQL-backed). The "MariaDb" names
// on exports/types below are historical — this module predates the Postgres
// migration and the wire topics (veyra-public-mariadb, …) are part of the
// server contract, so they intentionally keep the old spelling.
import { authClient } from './client-core';
import { apiFetch } from '@/lib/api/nativeSession';
import { VeyraWebSocketClient } from '@/lib/realtime/websocket-realtime';

const PUBLIC_TOPIC = 'veyra-public-mariadb';
const PUBLIC_TABLES = new Set(['global_messages', 'announcement_messages']);
// Mirrors CONVERSATION_TABLES in server/realtime/realtime.mjs — these tables are
// broadcast on per-conversation topics instead of per-user topics.
const CONVERSATION_TABLES = new Set(['messages', 'message_reactions', 'polls', 'poll_options', 'poll_votes']);

export type MariaDbChange = {
  schema: string;
  table: string;
  eventType: string;
  operation?: string;
  actor_id?: string;
  keys: Record<string, string | number>;
  columns: string[];
  record?: Record<string, unknown>;
  refresh: true;
};
export type ChangeFilter = {
  event?: string;
  schema?: string;
  table?: string;
  filter?: string;
};
type Subscriber = {
  filter: ChangeFilter;
  callback: (payload: MariaDbChange & { new: Record<string, unknown>; old: Record<string, unknown> }) => void;
};
export type MariaDbChangeCallback = Subscriber['callback'];
type RealtimeChannel = ReturnType<typeof authClient.channel>;

const subscribers = new Set<Subscriber>();
const reconnectListeners = new Set<() => void>();
let userId: string | null = null;
let userTopic: string | null = null;
let userTopicRequest: Promise<void> | null = null;
let userChannel: RealtimeChannel | null = null;
let publicChannel: RealtimeChannel | null = null;
const convChannels = new Map<string, RealtimeChannel>();
const convTopicRequests = new Map<string, Promise<void>>();
let releaseTimer: ReturnType<typeof setTimeout> | undefined;
let identityRevision = 0;

// WebSocket transport
let wsClient: VeyraWebSocketClient | null = null;
let wsConnected = false;
const wsTopicMap = new Map<string, Set<RealtimeChannel>>(); // topic -> channels using WebSocket
let wsFallbackToSupabase = false;
const wsEventListeners = new Set<(message: any) => void>();
const wsConnectListeners = new Set<() => void>();

function filterMatches(filter: string | undefined, keys: Record<string, string | number>) {
  if (!filter) return true;
  const match = filter.match(/^([a-z_][a-z0-9_]*)=(eq|is|in)\.(.*)$/i);
  if (!match) return true;
  const [, column, operator, rawValue] = match;
  const actual = keys[column];
  if (actual === undefined) return column === 'conversation_id' && keys.id !== undefined;
  if (operator.toLowerCase() === 'in') {
    const expected = rawValue.replace(/^\(|\)$/g, '').split(',').map((value) => value.replace(/^"|"$/g, ''));
    return expected.includes(String(actual));
  }
  return String(actual) === rawValue.replace(/^"|"$/g, '');
}

function matches(subscriber: Subscriber, change: MariaDbChange) {
  const { event = '*', schema = 'public', table } = subscriber.filter;
  return (schema === '*' || schema === change.schema)
    && (!table || table === '*' || table === change.table)
    && (event === '*' || event === change.eventType)
    && filterMatches(subscriber.filter.filter, change.keys);
}

function dispatch(message: unknown, publicOnly: boolean) {
  const envelope = message as { payload?: unknown };
  const maybeChange = (envelope?.payload ?? message) as { payload?: unknown };
  const change = (maybeChange?.payload ?? maybeChange) as MariaDbChange;
  if (!change || typeof change.table !== 'string' || !change.keys) return;

  const isPublic = PUBLIC_TABLES.has(change.table)
    || change.table === 'polls' && !change.keys.conversation_id;
  if (publicOnly !== isPublic) return;
  for (const subscriber of subscribers) {
    if (!matches(subscriber, change)) continue;
    subscriber.callback({ ...change, new: change.keys, old: change.keys });
  }
}

function notifyRealtimeReconnect() {
  for (const listener of reconnectListeners) {
    try {
      listener();
    } catch (error) {
      console.warn('Realtime reconnect listener failed:', error instanceof Error ? error.message : error);
    }
  }
}

// WebSocket message handler
function handleWebSocketMessage(message: any) {
  for (const listener of wsEventListeners) {
    try {
      listener(message);
    } catch (error) {
      console.warn('WebSocket event listener failed:', error instanceof Error ? error.message : error);
    }
  }
  if (message.type === 'db-change' && message.payload) {
    const change = message.payload;
    // Determine if this is a public or private change. The WebSocket carries
    // both kinds on one connection, so pass the change's own visibility —
    // dispatch() drops messages whose publicOnly flag doesn't match.
    const isPublic = PUBLIC_TABLES.has(change.table)
      || change.table === 'polls' && !change.keys?.conversation_id;

    // Dispatch to subscribers
    dispatch({ payload: change }, isPublic);
  }
}

// WebSocket is only worth attempting when there is a real endpoint: an
// explicit VITE_REALTIME_WS_URL (e.g. the standalone Altare realtime server),
// or the same-origin /ws endpoint served by the Node API. Vercel serverless
// functions cannot terminate WebSockets, so *.vercel.app hosts skip straight
// to Supabase Realtime unless an explicit URL is configured.
function websocketUrl(): string | null {
  const explicit = import.meta.env.VITE_REALTIME_WS_URL;
  if (explicit) return explicit;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app')) return null;
  if (typeof window === 'undefined') return null;
  return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host + '/ws';
}

// Mints a short-lived per-user ticket for the /ws handshake. Fetched fresh on
// every (re)connect so a long-lived tab never holds a stale credential.
async function fetchWsTicket(): Promise<string | null> {
  try {
    const response = await apiFetch('/api/realtime/ws-ticket');
    if (!response.ok) return null;
    const body = (await response.json()) as { ticket?: string };
    return body.ticket || null;
  } catch {
    return null;
  }
}

// Initialize WebSocket connection
function initWebSocket() {
  if (wsClient || wsFallbackToSupabase) return;

  const wsUrl = websocketUrl();
  if (!wsUrl) {
    wsFallbackToSupabase = true;
    return;
  }

  try {
    wsClient = new VeyraWebSocketClient({
      url: wsUrl,
      ticketProvider: fetchWsTicket,
      // Static token for the shanbase/postgresql relay, which predates the
      // ticket handshake. Veyra's own hub ignores it (ticket required).
      token: (import.meta.env.VITE_REALTIME_TOKEN as string | undefined) || undefined,
      userId: userId || undefined,
      onMessage: handleWebSocketMessage,
      onConnect: () => {
        console.log('WebSocket realtime connected');
        wsConnected = true;
        // Resubscribe to all topics
        resubscribeWebSocketTopics();
        for (const listener of wsConnectListeners) {
          try {
            listener();
          } catch (error) {
            console.warn('WebSocket connect listener failed:', error instanceof Error ? error.message : error);
          }
        }
      },
      onDisconnect: () => {
        console.log('WebSocket realtime disconnected');
        wsConnected = false;
        // Fallback to Supabase if WebSocket fails
        if (!wsFallbackToSupabase) {
          wsFallbackToSupabase = true;
          console.warn('Falling back to Supabase Realtime');
          fallbackToSupabase();
        }
      },
      onError: (error) => {
        console.error('WebSocket realtime error:', error);
      },
      reconnectInterval: 5000,
      maxReconnectAttempts: 5,
    });

    wsClient.connect();
  } catch (error) {
    console.error('Failed to initialize WebSocket client:', error);
    wsFallbackToSupabase = true;
    fallbackToSupabase();
  }
}

// Resubscribe to all WebSocket topics
function resubscribeWebSocketTopics() {
  if (!wsClient || !wsConnected) return;

  for (const [topic, channels] of wsTopicMap) {
    const first = channels.values().next().value as { convId?: string } | undefined;
    wsClient.subscribe(topic, first?.convId ? { conversation_id: first.convId } : undefined);
  }
}

// Subscribe to a topic via WebSocket
function subscribeWebSocketTopic(topic: string, channel: RealtimeChannel & { convId?: string }) {
  if (!wsClient || wsFallbackToSupabase) return false;

  if (!wsTopicMap.has(topic)) {
    wsTopicMap.set(topic, new Set());
  }
  wsTopicMap.get(topic)!.add(channel);

  if (wsConnected) {
    wsClient.subscribe(topic, channel.convId ? { conversation_id: channel.convId } : undefined);
  }

  return true;
}

// Unsubscribe from a topic via WebSocket
function unsubscribeWebSocketTopic(topic: string, channel: RealtimeChannel) {
  const channels = wsTopicMap.get(topic);
  if (!channels) return;

  channels.delete(channel);
  if (channels.size === 0) {
    wsTopicMap.delete(topic);
    if (wsClient && wsConnected) {
      wsClient.unsubscribe(topic);
    }
  }
}

// Fallback to Supabase Realtime
function fallbackToSupabase() {
  wsFallbackToSupabase = true;

  // Close WebSocket connection
  if (wsClient) {
    wsClient.disconnect();
    wsClient = null;
  }
  wsConnected = false;
  wsTopicMap.clear();

  // Channels opened while WebSocket was preferred are mock objects that never
  // subscribed anywhere — drop them so the ensure* helpers reopen genuine
  // Supabase channels for the subscribers that are still registered.
  userChannel = null;
  publicChannel = null;
  userTopic = null;
  convChannels.clear();

  ensurePublicChannel();
  const neededConversations = new Set(
    [...subscribers].map(subscriberConversationId).filter(Boolean) as string[],
  );
  for (const conversationId of neededConversations) void ensureConversationChannel(conversationId);
  if (userId && subscribers.size) void ensureUserTopic();

  notifyRealtimeReconnect();
}

// ── Accessors for other realtime consumers (presence, typing) ──────────

// True when the custom WebSocket transport is configured and has not fallen
// back to Supabase. Presence/typing can ride the same connection.
export function isWebSocketRealtimeAvailable(): boolean {
  return !wsFallbackToSupabase && websocketUrl() !== null;
}

// Kick off the shared WebSocket connection (idempotent) and return the
// client, or null when the transport is unavailable/fell back.
export function ensureRealtimeWebSocket(): VeyraWebSocketClient | null {
  if (wsFallbackToSupabase) return null;
  initWebSocket();
  return wsClient;
}

// Live client handle — null until connected or after fallback.
export function getRealtimeWebSocket(): VeyraWebSocketClient | null {
  return wsFallbackToSupabase ? null : wsClient;
}

export function isRealtimeWebSocketConnected(): boolean {
  return wsConnected && !wsFallbackToSupabase;
}

// Fires on every (re)connect — presence registrations must be re-sent.
export function onWebSocketReconnect(listener: () => void) {
  wsConnectListeners.add(listener);
  return () => { wsConnectListeners.delete(listener); };
}

// Fires for every raw WebSocket message (presence-sync, broadcast, …).
export function onWebSocketMessage(listener: (message: any) => void) {
  wsEventListeners.add(listener);
  return () => { wsEventListeners.delete(listener); };
}

// Fires when a shared realtime channel recovers to SUBSCRIBED after dropping.
// Broadcasts missed while the channel was down are not replayed, so callers
// should resync the data they were subscribed to.
export function onMariaDbRealtimeReconnect(listener: () => void) {
  reconnectListeners.add(listener);
  return () => { reconnectListeners.delete(listener); };
}

function openChannel(topic: string, publicOnly: boolean, convId?: string) {
  // Try WebSocket first
  if (!wsFallbackToSupabase) {
    initWebSocket();
    // The mock channel IS the object tracked in wsTopicMap, so unsubscribe
    // later removes the exact same entry (previously a different object was
    // stored, leaking subscriptions on conversation switches).
    const wsChannel = {
      topic,
      publicOnly,
      convId,
      on: () => ({ subscribe: () => {} }),
      subscribe: (callback?: any) => {
        if (callback) callback('SUBSCRIBED');
        return { unsubscribe: () => {} };
      },
    } as any;
    if (subscribeWebSocketTopic(topic, wsChannel)) {
      return wsChannel;
    }
  }

  // Fallback to Supabase Realtime
  const channel = authClient.channel(topic);
  let subscribedOnce = false;
  let degraded = false;
  channel
    .on('broadcast', { event: 'db-change' }, (message: unknown) => dispatch(message, publicOnly))
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        if (degraded) notifyRealtimeReconnect();
        degraded = false;
        subscribedOnce = true;
      } else if (subscribedOnce) {
        degraded = true;
      }
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        console.warn('MariaDB live-update channel status:', status);
      }
    });
  return channel;
}

function subscriberConversationId(subscriber: Subscriber): string | null {
  const table = subscriber.filter.table;
  if (table && table !== '*' && !CONVERSATION_TABLES.has(table)) return null;
  const match = String(subscriber.filter.filter || '').match(/^conversation_id=(?:eq|is)\.(.+)$/i);
  if (!match) return null;
  return match[1].replace(/^"|"$/g, '') || null;
}

async function ensureConversationChannel(conversationId: string) {
  if (convChannels.has(conversationId) || convTopicRequests.has(conversationId)) return;
  const request = (async () => {
    try {
      const response = await apiFetch(`/api/realtime/topic?conversation_id=${encodeURIComponent(conversationId)}`);
      const result = await response.json() as { topic?: string };
      if (!response.ok || !result.topic) return;
      if (!subscribers.size || ![...subscribers].some((s) => subscriberConversationId(s) === conversationId)) return;
      convChannels.set(conversationId, openChannel(result.topic, false, conversationId));
    } catch (error) {
      console.warn('Could not initialize conversation live updates:', error instanceof Error ? error.message : 'network error');
    } finally {
      convTopicRequests.delete(conversationId);
    }
  })();
  convTopicRequests.set(conversationId, request);
}

function releaseConversationChannel(conversationId: string) {
  const channel = convChannels.get(conversationId);
  if (!channel) return;
  convChannels.delete(conversationId);
  
  // Clean up WebSocket subscription if using WebSocket
  if (!wsFallbackToSupabase && wsTopicMap.has(channel.topic)) {
    unsubscribeWebSocketTopic(channel.topic, channel);
  }
  
  void authClient.removeChannel(channel);
}

function ensurePublicChannel() {
  if (!publicChannel && [...subscribers].some(({ filter }) => {
    const table = filter.table;
    return !table || table === '*' || table === 'polls' || PUBLIC_TABLES.has(table);
  })) publicChannel = openChannel(PUBLIC_TOPIC, true);
}

async function ensureUserTopic() {
  if (!userId || userChannel || userTopicRequest) return userTopicRequest;
  const requestedUser = userId;
  const revision = identityRevision;
  userTopicRequest = (async () => {
    try {
      const response = await apiFetch('/api/realtime/topic');
      const result = await response.json() as { topic?: string };
      if (!response.ok || !result.topic || userId !== requestedUser || identityRevision !== revision) return;
      userTopic = result.topic;
      if (subscribers.size) userChannel = openChannel(userTopic, false);
    } catch (error) {
      console.warn('Could not initialize MariaDB live updates:', error instanceof Error ? error.message : 'network error');
    } finally {
      userTopicRequest = null;
      if (userId && subscribers.size && (userId !== requestedUser || identityRevision !== revision)) {
        void ensureUserTopic();
      }
    }
  })();
  return userTopicRequest;
}

export function setMariaDbRealtimeUserId(nextUserId: string | null) {
  if (userId === nextUserId) return;
  userId = nextUserId;
  userTopic = null;
  identityRevision++;
  
  // Update WebSocket user ID
  if (wsClient) {
    wsClient.disconnect();
    wsClient = null;
    wsConnected = false;
    wsTopicMap.clear();
    if (userId && subscribers.size) {
      initWebSocket();
    }
  }
  
  // Conversation topics are membership-scoped, not user-scoped — drop them so
  // a different account cannot keep listening to the previous user's chats.
  for (const conversationId of [...convChannels.keys()]) releaseConversationChannel(conversationId);
  convTopicRequests.clear();
  if (userChannel) {
    const previous = userChannel;
    userChannel = null;
    void authClient.removeChannel(previous);
  }
  if (userId && subscribers.size) void ensureUserTopic();
}

function scheduleChannelRelease() {
  if (releaseTimer) return;
  releaseTimer = setTimeout(() => {
    releaseTimer = undefined;
    if (subscribers.size) return;
    const channels = [userChannel, publicChannel, ...convChannels.values()].filter(Boolean) as RealtimeChannel[];
    userChannel = null;
    publicChannel = null;
    userTopic = null;
    convChannels.clear();
    convTopicRequests.clear();
    
    // Clean up WebSocket subscriptions
    if (!wsFallbackToSupabase && wsClient) {
      for (const [topic, channels] of wsTopicMap) {
        for (const channel of channels) {
          unsubscribeWebSocketTopic(topic, channel);
        }
      }
      wsTopicMap.clear();
    }
    
    channels.forEach((channel) => void authClient.removeChannel(channel));
  }, 20_000);
}

export function subscribeMariaDbChanges(filter: ChangeFilter, callback: Subscriber['callback']) {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = undefined;
  const subscriber = { filter, callback };
  subscribers.add(subscriber);
  
  // Initialize WebSocket if not already done
  if (!wsFallbackToSupabase) {
    initWebSocket();
  }
  
  ensurePublicChannel();
  const conversationId = subscriberConversationId(subscriber);
  if (conversationId) void ensureConversationChannel(conversationId);
  if (userId) {
    if (userTopic && !userChannel) userChannel = openChannel(userTopic, false);
    else void ensureUserTopic();
  }

  return () => {
    subscribers.delete(subscriber);
    if (!subscribers.size) {
      scheduleChannelRelease();
      return;
    }
    // Drop conversation channels no remaining subscriber needs so hopping
    // between chats does not accumulate websocket channels.
    const needed = new Set([...subscribers].map(subscriberConversationId).filter(Boolean) as string[]);
    for (const id of [...convChannels.keys()]) {
      if (!needed.has(id)) releaseConversationChannel(id);
    }
  };
}
