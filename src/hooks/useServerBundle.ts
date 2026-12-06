import { useEffect, useSyncExternalStore } from "react";
import {
  getCachedBundle, subscribeServer, loadServerBundle,
  type ServerBundle,
} from "@/lib/chat/serverCache";

/**
 * Stale-while-revalidate server bundle: paints the cached detail/channels
 * instantly on mount (if primed), refreshes in the background, and
 * re-renders whenever the cache updates.
 */
export function useServerBundle(serverId: string): {
  bundle: ServerBundle | null;
  loading: boolean;
  refresh: () => Promise<ServerBundle>;
} {
  const bundle = useSyncExternalStore(
    (onStoreChange) => subscribeServer(serverId, onStoreChange),
    () => getCachedBundle(serverId) ?? null,
    () => null,
  );

  // Load (deduped) on mount / server switch; cached data paints first.
  useEffect(() => {
    let cancelled = false;
    void loadServerBundle(serverId).catch(() => {
      if (!cancelled) {
        // Surface via bundle staying null → caller shows error/redirect.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [serverId]);

  return {
    bundle,
    loading: !bundle,
    refresh: () => loadServerBundle(serverId, true),
  };
}
