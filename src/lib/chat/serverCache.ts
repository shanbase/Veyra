import {
  listMyServers, getServer, listServerChannels,
  type ServerSummary, type ServerDetail, type ServerChannel, type ServerCategory,
} from "@/lib/chat/servers";

// In-memory SWR cache for server surfaces. Switching servers used to blank
// the sidebar and refetch getServer + listServerChannels from scratch (two
// RPCs, each several DB queries) every time. Now the last-known payload
// paints instantly and refreshes in the background; realtime bursts are
// debounced into a single refresh. Entries are keyed by server id and
// dropped on sign-out via clearServerCache().

export interface ServerBundle {
  detail: ServerDetail;
  categories: ServerCategory[];
  channels: ServerChannel[];
}

const cache = new Map<string, ServerBundle>();
const inflight = new Map<string, Promise<ServerBundle>>();
const listeners = new Map<string, Set<() => void>>();

let myServersCache: ServerSummary[] | null = null;
let myServersInflight: Promise<ServerSummary[]> | null = null;

function notify(serverId: string) {
  const set = listeners.get(serverId);
  if (set) for (const fn of set) fn();
}

export function subscribeServer(serverId: string, fn: () => void): () => void {
  let set = listeners.get(serverId);
  if (!set) {
    set = new Set();
    listeners.set(serverId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) listeners.delete(serverId);
  };
}

export function getCachedBundle(serverId: string): ServerBundle | undefined {
  return cache.get(serverId);
}

/** Fetch (or reuse the in-flight fetch for) a server bundle. Updates the
 *  cache and notifies subscribers; callers should also subscribe for
 *  background refreshes. */
export function loadServerBundle(serverId: string, force = false): Promise<ServerBundle> {
  const existing = inflight.get(serverId);
  if (existing && !force) return existing;
  const promise = (async () => {
    const [detail, ch] = await Promise.all([
      getServer(serverId),
      listServerChannels(serverId),
    ]);
    const bundle: ServerBundle = {
      detail,
      categories: ch.categories,
      channels: ch.channels.filter((c) => c.kind === "channel"),
    };
    cache.set(serverId, bundle);
    notify(serverId);
    return bundle;
  })();
  inflight.set(serverId, promise);
  promise
    .catch(() => {})
    .finally(() => {
      if (inflight.get(serverId) === promise) inflight.delete(serverId);
    });
  return promise;
}

export function invalidateServer(serverId: string) {
  cache.delete(serverId);
  notify(serverId);
}

export function clearServerCache() {
  cache.clear();
  inflight.clear();
  myServersCache = null;
  myServersInflight = null;
  for (const set of listeners.values()) for (const fn of set) fn();
  listeners.clear();
}

export function getCachedMyServers(): ServerSummary[] | null {
  return myServersCache;
}

// Insert a freshly-created/joined server into the cached list (appended —
// listMyServers orders by created_at ASC, so the newest server is last) so
// the rail paints it without waiting for the background refetch.
export function primeMyServers(server: ServerSummary | null | undefined) {
  if (!server?.id) return;
  if (!myServersCache) {
    myServersCache = [server];
    return;
  }
  if (myServersCache.some((s) => s.id === server.id)) return;
  myServersCache = [...myServersCache, server];
}

export function loadMyServers(force = false): Promise<ServerSummary[]> {
  if (myServersCache && !force) return Promise.resolve(myServersCache);
  if (myServersInflight && !force) return myServersInflight;
  myServersInflight = listMyServers()
    .then((rows) => {
      myServersCache = rows;
      return rows;
    })
    .finally(() => {
      myServersInflight = null;
    });
  return myServersInflight;
}
