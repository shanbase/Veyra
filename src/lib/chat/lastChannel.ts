import { hasPerm, PERMISSIONS } from "./permissions";
import type { ServerChannel } from "./servers";

// Per-server "where I left off" channel, Discord-style: entering a server
// lands you back in the last channel you had open there. Keyed by user so
// a shared browser does not leak one account's place into another's.
const PREFIX = "veyra:last-channel";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function lastChannelKey(userId: string, serverId: string): string {
  return `${PREFIX}:${userId}:${serverId}`;
}

export function getLastChannelId(
  userId: string | null | undefined,
  serverId: string | null | undefined,
  storage: StorageLike | null = defaultStorage(),
): string | null {
  if (!userId || !serverId || !storage) return null;
  try {
    return storage.getItem(lastChannelKey(userId, serverId));
  } catch {
    return null;
  }
}

export function setLastChannelId(
  userId: string,
  serverId: string,
  channelId: string,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!userId || !serverId || !channelId || !storage) return;
  try {
    storage.setItem(lastChannelKey(userId, serverId), channelId);
  } catch {
    // Storage full/blocked — landing falls back to #general, not fatal.
  }
}

export function clearLastChannelId(
  userId: string | null | undefined,
  serverId: string | null | undefined,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!userId || !serverId || !storage) return;
  try {
    storage.removeItem(lastChannelKey(userId, serverId));
  } catch {
    // Ignore — a stale id is filtered out on read anyway.
  }
}

/** Channels the sidebar would show this user (VIEW_CHANNEL gate, admin bypass). */
export function visibleServerChannels(channels: ServerChannel[]): ServerChannel[] {
  return channels.filter((c) => hasPerm(c.permissions, PERMISSIONS.VIEW_CHANNEL));
}

/**
 * Landing channel for a server entry with no `?ch=`:
 * remembered channel (if still visible) → a channel named "general" →
 * lowest-position visible channel. Null when nothing is visible.
 */
export function pickServerLandingChannel(
  channels: ServerChannel[],
  rememberedChannelId: string | null | undefined,
): ServerChannel | null {
  const visible = visibleServerChannels(channels);
  if (visible.length === 0) return null;
  if (rememberedChannelId) {
    const remembered = visible.find((c) => c.id === rememberedChannelId);
    if (remembered) return remembered;
  }
  const general = visible.find((c) => c.name.trim().toLowerCase() === "general");
  if (general) return general;
  return [...visible].sort((a, b) => a.position - b.position)[0];
}
