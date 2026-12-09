import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import {
  joinWsPresenceChannel,
  onWsChannelBroadcast,
  sendWsChannelBroadcast,
  updateWsPresenceState,
  wsPresenceSupported,
} from "@/lib/realtime/wsPresence";

interface PresenceState {
  odataclause: string;
  user_id: string;
  online_at: string;
}

export interface CallSignal {
  kind: "incoming" | "declined";
  user_id: string;
  video?: boolean;
  name?: string;
}

function presenceOnlineSet(presences: Array<Record<string, any>>, selfId: string): Set<string> {
  const online = new Set<string>();
  for (const presence of presences) {
    const id = presence?.user_id;
    if (id && id !== selfId) online.add(id);
  }
  return online;
}

export function usePresence(
  conversationId: string | null,
  options?: { onCallSignal?: (signal: CallSignal) => void },
) {
  const { user } = useAuth();
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());
  const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingExpiryRef = useRef(new Map<string, number>());
  const wsChannelRef = useRef<string | null>(null);
  const callSignalHandlerRef = useRef(options?.onCallSignal);
  callSignalHandlerRef.current = options?.onCallSignal;
  const emitCallSignal = (payload: unknown) => {
    const signal = payload as CallSignal;
    if (!signal?.user_id || signal.user_id === user?.id) return;
    callSignalHandlerRef.current?.(signal);
  };

  useEffect(() => {
    if (!user || !conversationId) return;

    // Self-hosted WebSocket transport: presence + typing ride the same
    // connection as db-change events. Preferred whenever configured — the
    // Supabase socket is the flaky one, especially inside mobile WebViews.
    if (wsPresenceSupported()) {
      const channelName = `presence:${conversationId}`;
      wsChannelRef.current = channelName;
      const state = { user_id: user.id, online_at: new Date().toISOString() };

      const leaveChannel = joinWsPresenceChannel(channelName, state, (presences) => {
        setOnlineUsers(presenceOnlineSet(presences, user.id));
      });
      const leaveTyping = onWsChannelBroadcast(channelName, "typing", (payload) => {
        const typerId = (payload as { user_id?: string } | undefined)?.user_id;
        if (!typerId || typerId === user.id) return;
        const until = Date.now() + 3000;
        typingExpiryRef.current.set(typerId, Math.max(typingExpiryRef.current.get(typerId) || 0, until));
        setTypingUsers((previous) => {
          if (previous.has(typerId)) return previous;
          const next = new Set(previous);
          next.add(typerId);
          return next;
        });
      });

      const leaveCall = onWsChannelBroadcast(channelName, "veyra-call", (payload) => emitCallSignal(payload));

      const heartbeat = window.setInterval(() => {
        updateWsPresenceState(channelName, { online_at: new Date().toISOString() });
      }, 30000);

      const expiryTimer = window.setInterval(() => {
        const now = Date.now();
        setTypingUsers((previous) => {
          const current = new Set([...previous].filter((id) => (typingExpiryRef.current.get(id) || 0) > now));
          if (current.size !== previous.size) return current;
          return previous;
        });
      }, 1000);

      return () => {
        window.clearInterval(expiryTimer);
        window.clearInterval(heartbeat);
        typingExpiryRef.current.clear();
        wsChannelRef.current = null;
        leaveTyping();
        leaveCall();
        leaveChannel();
      };
    }

    const channel = supabase.channel(`presence:${conversationId}`);
    channelRef.current = channel;

    channel
      .on("broadcast", { event: "veyra-call" }, ({ payload }) => emitCallSignal(payload))
      // Typing uses broadcast, not presence state: it's fire-and-forget
      // pub/sub (~100-300ms) instead of the slower track→sync→diff path,
      // and receivers self-expire entries so no stop event or clock sync
      // is needed.
      .on("broadcast", { event: "typing" }, ({ payload }) => {
        const typerId = (payload as { user_id?: string } | undefined)?.user_id;
        if (!typerId || typerId === user.id) return;
        const until = Date.now() + 3000;
        typingExpiryRef.current.set(typerId, Math.max(typingExpiryRef.current.get(typerId) || 0, until));
        setTypingUsers((previous) => {
          if (previous.has(typerId)) return previous;
          const next = new Set(previous);
          next.add(typerId);
          return next;
        });
      })
      .on("presence", { event: "sync" }, () => {
        const state = channel.presenceState();
        const online = new Set<string>();

        Object.values(state).forEach((presences: any) => {
          presences.forEach((presence: PresenceState) => {
            if (presence.user_id !== user.id) online.add(presence.user_id);
          });
        });

        setOnlineUsers(online);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await channel.track({
            user_id: user.id,
            online_at: new Date().toISOString(),
          });
        }
      });

    // Refresh presence periodically so other clients see a live online_at
    // instead of a stale entry.
    const heartbeat = window.setInterval(() => {
      void channel.track({
        user_id: user.id,
        online_at: new Date().toISOString(),
      }).catch(() => undefined);
    }, 30000);

    const expiryTimer = window.setInterval(() => {
      const now = Date.now();
      setTypingUsers((previous) => {
        const current = new Set([...previous].filter((id) => (typingExpiryRef.current.get(id) || 0) > now));
        if (current.size !== previous.size) return current;
        return previous;
      });
    }, 1000);

    return () => {
      window.clearInterval(expiryTimer);
      window.clearInterval(heartbeat);
      typingExpiryRef.current.clear();
      wsChannelRef.current = null;
      if (channelRef.current === channel) channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [user, conversationId]);

  const setTyping = useCallback(
    (isTyping: boolean) => {
      // DMs and group conversations both have a presence channel; broadcast
      // channels (global/announcements) don't.
      if (!user || !conversationId || !isTyping) return;
      if (wsChannelRef.current) {
        sendWsChannelBroadcast(wsChannelRef.current, "typing", { user_id: user.id });
        return;
      }
      const channel = channelRef.current;
      if (!channel) return;
      void channel
        .send({ type: "broadcast", event: "typing", payload: { user_id: user.id } })
        .catch(() => undefined);
    },
    [user, conversationId]
  );

  const broadcastCallSignal = useCallback(
    (signal: { kind: CallSignal["kind"]; video?: boolean }) => {
      if (!user || !conversationId) return;
      const payload: CallSignal = {
        kind: signal.kind,
        user_id: user.id,
        video: !!signal.video,
        name: (user as any).display_name || (user as any).username || undefined,
      };
      if (wsChannelRef.current) {
        sendWsChannelBroadcast(wsChannelRef.current, "veyra-call", payload);
        return;
      }
      const channel = channelRef.current;
      if (!channel) return;
      void channel
        .send({ type: "broadcast", event: "veyra-call", payload })
        .catch(() => undefined);
    },
    [user, conversationId],
  );

  return { onlineUsers, typingUsers, setTyping, broadcastCallSignal };
}

let globalPresenceChannel: ReturnType<typeof supabase.channel> | null = null;
let globalOnlineUsersSet = new Set<string>();
const globalPresenceListeners = new Set<(users: Set<string>) => void>();
let globalPresenceUserId: string | null = null;
let globalHeartbeatTimer: ReturnType<typeof setInterval> | null = null;

export function useGlobalPresence() {
  const { user } = useAuth();
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(globalOnlineUsersSet);

  useEffect(() => {
    if (!user) return;
    const listener = (users: Set<string>) => setOnlineUsers(new Set(users));
    globalPresenceListeners.add(listener);

    // WebSocket transport path — same shared connection as chat realtime.
    if (wsPresenceSupported()) {
      const channelName = "global-presence";
      const state = { user_id: user.id, online_at: new Date().toISOString() };
      const leaveChannel = joinWsPresenceChannel(channelName, state, (presences) => {
        globalOnlineUsersSet = presenceOnlineSet(presences, user.id);
        globalPresenceListeners.forEach((l) => l(globalOnlineUsersSet));
      });
      const heartbeat = setInterval(() => {
        updateWsPresenceState(channelName, { online_at: new Date().toISOString() });
      }, 60000);

      setOnlineUsers(new Set(globalOnlineUsersSet));

      return () => {
        clearInterval(heartbeat);
        globalPresenceListeners.delete(listener);
        leaveChannel();
      };
    }

    if (!globalPresenceChannel) {
      globalPresenceChannel = supabase.channel("global-presence");
      globalPresenceUserId = user.id;

      globalPresenceChannel
        .on("presence", { event: "sync" }, () => {
          const state = globalPresenceChannel!.presenceState();
          const online = new Set<string>();

          Object.values(state).forEach((presences: any) => {
            presences.forEach((presence: { user_id: string }) => {
              online.add(presence.user_id);
            });
          });

          globalOnlineUsersSet = online;
          globalPresenceListeners.forEach((l) => l(online));
        })
        .subscribe(async (status) => {
          if (status === "SUBSCRIBED") {
            await globalPresenceChannel!.track({
              user_id: user.id,
              online_at: new Date().toISOString(),
            });
          }
        });

      // Keep online_at fresh so peers do not see a stale presence entry.
      globalHeartbeatTimer = setInterval(() => {
        const currentUserId = globalPresenceUserId;
        if (!currentUserId || !globalPresenceChannel) return;
        void globalPresenceChannel.track({
          user_id: currentUserId,
          online_at: new Date().toISOString(),
        }).catch(() => undefined);
      }, 60000);
    } else {
      globalPresenceUserId = user.id;
      void globalPresenceChannel.track({
        user_id: user.id,
        online_at: new Date().toISOString(),
      }).catch(() => undefined);
    }

    setOnlineUsers(new Set(globalOnlineUsersSet));

    return () => {
      globalPresenceListeners.delete(listener);
      // Tear the shared channel down once the last consumer unmounts so a
      // signed-out or idle client does not linger as "online".
      if (globalPresenceListeners.size === 0 && globalPresenceChannel) {
        const channel = globalPresenceChannel;
        globalPresenceChannel = null;
        globalPresenceUserId = null;
        globalOnlineUsersSet = new Set();
        if (globalHeartbeatTimer) {
          clearInterval(globalHeartbeatTimer);
          globalHeartbeatTimer = null;
        }
        void supabase.removeChannel(channel);
      }
    };
  }, [user]);

  return { onlineUsers };
}
