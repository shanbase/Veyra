import { authClient } from './client-core';
import { apiFetch } from '@/lib/api/nativeSession';
import { VeyraWebSocketClient } from '@/lib/realtime/websocket-realtime';

const PUBLIC_TOPIC = 'veyra-public-mariadb';
const PUBLIC_TABLES = new Set(['global_messages', 'announcement_messages']);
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

let wsClient: VeyraWebSocketClient | null = null;
let wsConnected = false;
const wsTopicMap = new Map<string, Set<RealtimeChannel>>();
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
    const isPublic = PUBLIC_TABLES.has(change.table)
      || change.table === 'polls' && !change.keys?.conversation_id;

    dispatch({ payload: change }, isPublic);
  }
}

function websocketUrl(): string | null {
  const explicit = import.meta.env.VITE_REALTIME_WS_URL;
  if (explicit) return explicit;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app')) return null;
  if (typeof window === 'undefined') return null;
  return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host + '/ws';
}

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
      token: (import.meta.env.VITE_REALTIME_TOKEN as string | undefined) || undefined,
      userId: userId || undefined,
      onMessage: handleWebSocketMessage,
      onConnect: () => {
        wsConnected = true;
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
        wsConnected = false;
        if (!wsFallbackToSupabase) {
          wsFallbackToSupabase = true;
          fallbackToSupabase();
        }
      },
      onError: (error) => {
        console.warn('WebSocket realtime error:', error);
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

function resubscribeWebSocketTopics() {
  if (!wsClient || !wsConnected) return;

  for (const [topic, channels] of wsTopicMap) {
    const first = channels.values().next().value as { convId?: string } | undefined;
    wsClient.subscribe(topic, first?.convId ? { conversation_id: first.convId } : undefined);
  }
}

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

function fallbackToSupabase() {
  wsFallbackToSupabase = true;

  if (wsClient) {
    wsClient.disconnect();
    wsClient = null;
  }
  wsConnected = false;
  wsTopicMap.clear();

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

export function isWebSocketRealtimeAvailable(): boolean {
  return !wsFallbackToSupabase && websocketUrl() !== null;
}

export function ensureRealtimeWebSocket(): VeyraWebSocketClient | null {
  if (wsFallbackToSupabase) return null;
  initWebSocket();
  return wsClient;
}

export function getRealtimeWebSocket(): VeyraWebSocketClient | null {
  return wsFallbackToSupabase ? null : wsClient;
}

export function isRealtimeWebSocketConnected(): boolean {
  return wsConnected && !wsFallbackToSupabase;
}

export function onWebSocketReconnect(listener: () => void) {
  wsConnectListeners.add(listener);
  return () => { wsConnectListeners.delete(listener); };
}

export function onWebSocketMessage(listener: (message: any) => void) {
  wsEventListeners.add(listener);
  return () => { wsEventListeners.delete(listener); };
}

export function onMariaDbRealtimeReconnect(listener: () => void) {
  reconnectListeners.add(listener);
  return () => { reconnectListeners.delete(listener); };
}

function openChannel(topic: string, publicOnly: boolean, convId?: string) {
  if (!wsFallbackToSupabase) {
    initWebSocket();
    const wsChannel = {
      topic,
      publicOnly,
      convId,
      on: () => ({ subscribe: () => {} }),
      subscribe: (callback?: any) => {
        if (callback) callback('SUBSCRIBED');
        return { unsubscribe: () => {} };
      },
      unsubscribe: () => {},
      state: 'joined',
    } as any;
    if (subscribeWebSocketTopic(topic, wsChannel)) {
      return wsChannel;
    }
  }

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

  if (wsClient) {
    wsClient.disconnect();
    wsClient = null;
    wsConnected = false;
    wsTopicMap.clear();
    if (userId && subscribers.size) {
      initWebSocket();
    }
  }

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
    const needed = new Set([...subscribers].map(subscriberConversationId).filter(Boolean) as string[]);
    for (const id of [...convChannels.keys()]) {
      if (!needed.has(id)) releaseConversationChannel(id);
    }
  };
}
