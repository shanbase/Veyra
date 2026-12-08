const PREFIX = "veyra-cache:v2:";
const LEGACY_PREFIXES = ["chatt-cache:v2:", "chatt-cache:", "veyra-cache:"];
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MESSAGES_PER_CHANNEL = 50;

interface Envelope<T> {
  t: number;
  k: string;
  v: T;
}

let legacyPurged = false;
function purgeLegacy(): void {
  if (legacyPurged) return;
  legacyPurged = true;
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (LEGACY_PREFIXES.some((p) => k.startsWith(p))) toRemove.push(k);
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch { void 0; }
}

function read<T>(key: string): T | null {
  purgeLegacy();
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Envelope<T>;
    if (!parsed || typeof parsed.t !== "number") return null;
    if (Date.now() - parsed.t > TTL_MS) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    if (parsed.k !== key) {
      localStorage.removeItem(PREFIX + key);
      return null;
    }
    return parsed.v;
  } catch {
    return null;
  }
}

function evictOldestEntries(count: number): void {
  try {
    const entries: Array<{ key: string; t: number }> = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(PREFIX)) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(k) || "{}") as Envelope<unknown>;
        entries.push({ key: k, t: typeof parsed.t === "number" ? parsed.t : 0 });
      } catch {
        entries.push({ key: k, t: 0 });
      }
    }
    entries.sort((a, b) => a.t - b.t);
    for (const entry of entries.slice(0, count)) localStorage.removeItem(entry.key);
  } catch { void 0; }
}

function write<T>(key: string, value: T): void {
  purgeLegacy();
  const env: Envelope<T> = { t: Date.now(), k: key, v: value };
  const serialized = JSON.stringify(env);
  try {
    localStorage.setItem(PREFIX + key, serialized);
  } catch {
    try {
      evictOldestEntries(10);
      localStorage.setItem(PREFIX + key, serialized);
    } catch {
      try {
        localStorage.removeItem(PREFIX + key);
      } catch { void 0; }
    }
  }
}

export function getCachedMessages<T = unknown>(channel: string | null | undefined): T[] | null {
  if (!channel) return null;
  return read<T[]>(`msgs:${channel}`);
}

export function setCachedMessages<T = unknown>(
  channel: string | null | undefined,
  messages: T[],
): void {
  if (!channel) return;
  const trimmed =
    messages.length > MAX_MESSAGES_PER_CHANNEL
      ? messages.slice(messages.length - MAX_MESSAGES_PER_CHANNEL)
      : messages;
  write(`msgs:${channel}`, trimmed);
}

export function getCachedDmList<T = unknown>(userId: string | null | undefined): T[] | null {
  if (!userId) return null;
  return read<T[]>(`dms:${userId}`);
}

export function setCachedDmList<T = unknown>(
  userId: string | null | undefined,
  list: T[],
): void {
  if (!userId) return;
  write(`dms:${userId}`, list);
}

export function cachedGet<T = unknown>(key: string): T | null {
  return read<T>(key);
}

export function cachedSet<T = unknown>(key: string, value: T): void {
  write(key, value);
}

export function clearChatCache(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith(PREFIX) || LEGACY_PREFIXES.some((p) => k.startsWith(p))) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch { void 0; }
}
