import type { Database } from './types';
import { authClient } from './client-core';
import { apiFetch } from '@/lib/api/nativeSession';
import { fromMariaDB, rpcMariaDB } from './data-api';
import { subscribeMariaDbChanges, type ChangeFilter, type MariaDbChangeCallback } from './mariadb-realtime';

async function sendNotificationTest() {
  try {
    const response = await apiFetch('/api/notifications/test', {
      method: 'POST',
    });
    const data = await response.json() as { ok?: boolean; error?: string | null };
    return response.ok ? { data, error: null } : { data: null, error: { message: data.error || 'Notification failed.' } };
  } catch (error) {
    return { data: null, error: { message: error instanceof Error ? error.message : 'Notification failed.' } };
  }
}

const functionsClient = new Proxy(authClient.functions, {
  get(target, property, receiver) {
    if (property === 'invoke') return (name: string) =>
      name === 'send-ntfy' ? sendNotificationTest() : target.invoke(name);
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

function mariaRealtimeChannel(name: string) {
  type MutableChannel = {
    on: (type: string, filter: unknown, callback: (payload: unknown) => void) => MutableChannel;
    subscribe: (callback?: (status: string, error?: unknown) => void) => MutableChannel;
    unsubscribe: () => Promise<string>;
  };
  const channel = authClient.channel(name) as unknown as MutableChannel;
  const originalOn = channel.on.bind(channel) as MutableChannel['on'];
  const originalSubscribe = channel.subscribe.bind(channel) as MutableChannel['subscribe'];
  const originalUnsubscribe = channel.unsubscribe.bind(channel);
  const databaseListeners: Array<{ filter: unknown; callback: (payload: unknown) => void }> = [];
  const databaseUnsubscribers: Array<() => void> = [];
  let hasNativeListeners = false;
  let nativeSubscribed = false;

  channel.on = (type: string, filter: unknown, callback: (payload: unknown) => void) => {
    if (type === 'postgres_changes') databaseListeners.push({ filter, callback });
    else {
      hasNativeListeners = true;
      originalOn(type, filter, callback);
    }
    return channel;
  };
  channel.subscribe = (callback?: (status: string) => void) => {
    if (databaseUnsubscribers.length || nativeSubscribed) return channel;
    for (const listener of databaseListeners) {
      databaseUnsubscribers.push(subscribeMariaDbChanges(
        listener.filter as ChangeFilter,
        listener.callback as MariaDbChangeCallback,
      ));
    }
    if (hasNativeListeners) {
      nativeSubscribed = true;
      return originalSubscribe((status: string, error?: unknown) => {
        callback?.(status);
        if (error) console.warn('Supabase Realtime channel error', error);
      }) as MutableChannel;
    }
    callback?.('SUBSCRIBED');
    return channel;
  };
  channel.unsubscribe = () => {
    databaseUnsubscribers.splice(0).forEach((unsubscribe) => unsubscribe());
    if (nativeSubscribed) {
      nativeSubscribed = false;
      return originalUnsubscribe() as Promise<string>;
    }
    return Promise.resolve('ok');
  };
  return channel;
}

// Supabase is used for Storage and Realtime presence. Authentication, table
// data, and RPC calls are handled by the Veyra API and MariaDB.
export const supabase = new Proxy(authClient, {
  get(target, property, receiver) {
    if (property === 'from') return (table: string) => fromMariaDB(table);
    // Session management RPCs are rejected server-side with a clear error;
    // route them through the data API like everything else.
    if (property === 'rpc') return (name: string, args?: Record<string, unknown>) => rpcMariaDB(name, args);
    if (property === 'channel') return (name: string) => mariaRealtimeChannel(name);
    if (property === 'functions') return functionsClient;
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
}) as typeof authClient & { __databaseType?: Database };
