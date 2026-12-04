// Presence + channel broadcast over the self-hosted WebSocket relay.
//
// Mirrors the semantics Veyra's Supabase presence channels provided
// (presence:<id> / global-presence) but rides the same VeyraWebSocketClient
// connection used for db-change events — so mobile clients whose Supabase
// socket dies keep accurate online status. Falls back transparently: hooks
// check wsPresenceSupported() and use the Supabase path when false.
import {
  ensureRealtimeWebSocket,
  getRealtimeWebSocket,
  isRealtimeWebSocketConnected,
  isWebSocketRealtimeAvailable,
  onWebSocketMessage,
  onWebSocketReconnect,
} from '@/integrations/supabase/mariadb-realtime';
import type { WebSocketMessage } from './websocket-realtime';

export type PresenceEntry = Record<string, any> & { user_id?: string; clientId?: string };

interface ChannelReg {
  refs: number;
  state: PresenceEntry;
  syncListeners: Set<(presences: PresenceEntry[]) => void>;
  broadcastListeners: Map<string, Set<(payload: any) => void>>;
}

const channels = new Map<string, ChannelReg>();
// Broadcast events ride ordinary topic subscriptions; namespace them so they
// can never collide with db-change topics.
const broadcastTopic = (channel: string) => `wsb:${channel}`;

let listenersRegistered = false;

function registerGlobalListeners() {
  if (listenersRegistered) return;
  listenersRegistered = true;

  onWebSocketMessage((message: WebSocketMessage) => {
    if (message.type === 'presence-sync' && typeof message.channel === 'string') {
      const reg = channels.get(message.channel);
      if (!reg) return;
      const presences = Array.isArray(message.presences) ? message.presences : [];
      for (const listener of reg.syncListeners) {
        try {
          listener(presences);
        } catch (error) {
          console.warn('Presence sync listener failed:', error instanceof Error ? error.message : error);
        }
      }
      return;
    }
    if (message.type === 'broadcast' && typeof message.topic === 'string') {
      const channel = message.topic.startsWith('wsb:') ? message.topic.slice(4) : null;
      if (!channel) return;
      const reg = channels.get(channel);
      const listeners = reg?.broadcastListeners.get(message.event || '');
      if (!listeners) return;
      for (const listener of listeners) {
        try {
          listener(message.payload);
        } catch (error) {
          console.warn('Presence broadcast listener failed:', error instanceof Error ? error.message : error);
        }
      }
    }
  });

  onWebSocketReconnect(() => {
    // The relay keeps no presence state across reconnects — re-join every
    // channel this client still cares about.
    const ws = getRealtimeWebSocket();
    if (!ws || !isRealtimeWebSocketConnected()) return;
    for (const [channel, reg] of channels) {
      if (!reg.refs) continue;
      ws.subscribe(broadcastTopic(channel));
      ws.presenceJoin(channel, reg.state);
    }
  });
}

export function wsPresenceSupported(): boolean {
  return isWebSocketRealtimeAvailable();
}

// Join (or add a listener to) a presence channel. `state` is published as the
// client's own presence entry (e.g. { user_id, online_at }). Returns a cleanup
// function; the channel is fully left once the last listener detaches.
export function joinWsPresenceChannel(
  channel: string,
  state: PresenceEntry,
  onSync: (presences: PresenceEntry[]) => void,
): () => void {
  registerGlobalListeners();
  ensureRealtimeWebSocket();

  let reg = channels.get(channel);
  const isNew = !reg;
  if (!reg) {
    reg = { refs: 0, state, syncListeners: new Set(), broadcastListeners: new Map() };
    channels.set(channel, reg);
  }
  reg.refs += 1;
  reg.state = { ...reg.state, ...state };
  reg.syncListeners.add(onSync);

  const ws = getRealtimeWebSocket();
  if (ws) {
    if (isNew) {
      ws.subscribe(broadcastTopic(channel));
      ws.presenceJoin(channel, reg.state);
    } else {
      ws.presenceUpdate(channel, reg.state);
    }
  }

  return () => {
    const current = channels.get(channel);
    if (!current) return;
    current.syncListeners.delete(onSync);
    current.refs -= 1;
    if (current.refs > 0) return;
    channels.delete(channel);
    const socket = getRealtimeWebSocket();
    if (socket) {
      socket.unsubscribe(broadcastTopic(channel));
      socket.presenceLeave(channel);
    }
  };
}

// Refresh the published presence state (heartbeat callers).
export function updateWsPresenceState(channel: string, state: PresenceEntry): void {
  const reg = channels.get(channel);
  if (!reg) return;
  reg.state = { ...reg.state, ...state };
  getRealtimeWebSocket()?.presenceUpdate(channel, reg.state);
}

// Fire-and-forget broadcast to other members of the channel (typing, etc).
export function sendWsChannelBroadcast(channel: string, event: string, payload: unknown): void {
  getRealtimeWebSocket()?.broadcast(broadcastTopic(channel), event, payload);
}

// Subscribe to a broadcast event on a joined channel.
export function onWsChannelBroadcast(
  channel: string,
  event: string,
  listener: (payload: any) => void,
): () => void {
  registerGlobalListeners();
  const reg = channels.get(channel);
  if (!reg) return () => {};
  let set = reg.broadcastListeners.get(event);
  if (!set) {
    set = new Set();
    reg.broadcastListeners.set(event, set);
  }
  set.add(listener);
  return () => { set!.delete(listener); };
}
