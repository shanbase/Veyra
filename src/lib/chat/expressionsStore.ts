import { create } from "zustand";
import { listMyServers, listMyExpressions, listServerEmojis, listServerStickers, type ServerSummary, type ServerEmoji, type ServerSticker } from "@/lib/chat/servers";

export interface GatewayServer {
  id: string;
  name: string;
  icon_url: string | null;
}

interface ExpressionsState {
  userId: string | null;
  servers: GatewayServer[];
  emojisByServer: Record<string, ServerEmoji[]>;
  stickersByServer: Record<string, ServerSticker[]>;
  emojiMap: Record<string, string>;
  loading: boolean;
  loadedForUserId: string | null;
  ensureLoaded: (userId: string | null) => Promise<void>;
  loadServerExpressions: (serverId: string) => Promise<void>;
  invalidate: () => void;
  reset: () => void;
}

let inflight: Promise<void> | null = null;

const EMPTY: Pick<ExpressionsState, "servers" | "emojisByServer" | "stickersByServer" | "emojiMap"> = {
  servers: [],
  emojisByServer: {},
  stickersByServer: {},
  emojiMap: {},
};

function buildEmojiMap(emojisByServer: Record<string, ServerEmoji[]>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const list of Object.values(emojisByServer)) {
    for (const e of list) {
      if (!(e.name in map)) map[e.name] = e.url;
    }
  }
  return map;
}

export const useExpressions = create<ExpressionsState>((set, get) => ({
  ...EMPTY,
  userId: null,
  loading: false,
  loadedForUserId: null,

  ensureLoaded: async (userId) => {
    if (!userId) {
      set({ ...EMPTY, userId: null, loadedForUserId: null, loading: false });
      inflight = null;
      return;
    }
    const state = get();
    if (state.loadedForUserId === userId && !state.loading) return;
    if (inflight && state.userId === userId) return inflight;

    set({ userId, loading: true });
    inflight = (async () => {
      try {
        const servers: ServerSummary[] = await listMyServers();
        if (get().userId !== userId) return;
        const gateway: GatewayServer[] = servers.map((s) => ({ id: s.id, name: s.name, icon_url: s.icon_url }));
        set({ servers: gateway, loadedForUserId: userId });
        const { emojis, stickers } = await listMyExpressions().catch(() => ({ emojis: [] as ServerEmoji[], stickers: [] as ServerSticker[] }));
        if (get().userId !== userId) return;
        const emojisByServer: Record<string, ServerEmoji[]> = {};
        const stickersByServer: Record<string, ServerSticker[]> = {};
        for (const e of emojis) (emojisByServer[e.server_id] ??= []).push(e);
        for (const s of stickers) (stickersByServer[s.server_id] ??= []).push(s);
        for (const g of gateway) {
          emojisByServer[g.id] ??= [];
          stickersByServer[g.id] ??= [];
        }
        set({
          emojisByServer,
          stickersByServer,
          emojiMap: buildEmojiMap(emojisByServer),
        });
      } catch {
        if (get().userId === userId) set({ loadedForUserId: userId });
      } finally {
        if (get().userId === userId) set({ loading: false });
        inflight = null;
      }
    })();
    return inflight;
  },

  loadServerExpressions: async (serverId) => {
    const state = get();
    if (state.emojisByServer[serverId] && state.stickersByServer[serverId]) return;
    try {
      const [emojis, stickers] = await Promise.all([
        listServerEmojis(serverId).catch(() => [] as ServerEmoji[]),
        listServerStickers(serverId).catch(() => [] as ServerSticker[]),
      ]);
      const cur = get();
      const emojisByServer = { ...cur.emojisByServer, [serverId]: emojis };
      set({
        emojisByServer,
        stickersByServer: { ...cur.stickersByServer, [serverId]: stickers },
        emojiMap: buildEmojiMap(emojisByServer),
      });
    } catch { void 0; }
  },

  reset: () => {
    inflight = null;
    set({ ...EMPTY, userId: null, loadedForUserId: null, loading: false });
  },

  // Drop the cached expression lists (keeps the signed-in user) so the next
  // ensureLoaded/loadServerExpressions refetches — e.g. right after uploading
  // or deleting a server emoji/sticker, which otherwise stays invisible in
  // chat and the picker until a full reload.
  invalidate: () => {
    inflight = null;
    set({ ...EMPTY, loadedForUserId: null, loading: false });
  },
}));
