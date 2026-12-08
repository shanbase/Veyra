import { apiFetch } from "@/lib/api/nativeSession";
import type { GifItem } from "./giphy";

const STORAGE_KEY = "veyra:gif-favorites:v1";
const MAX_FAVORITES = 100;
const listeners = new Set<() => void>();
let hydratePromise: Promise<void> | null = null;

function read(): GifItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isGifItem) : [];
  } catch {
    return [];
  }
}

function isGifItem(value: unknown): value is GifItem {
  const item = value as GifItem | null;
  return Boolean(item && typeof item.id === "string" && item.id && typeof item.sendUrl === "string" && item.sendUrl);
}

function write(items: GifItem[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_FAVORITES)));
  } catch { void 0; }
  listeners.forEach((listener) => listener());
}

export function getFavoriteGifs(): GifItem[] {
  return read();
}

export function isFavoriteGif(id: string): boolean {
  return read().some((item) => item.id === id);
}

function persistRemote(gif: GifItem, favorite: boolean) {
  const request = favorite
    ? apiFetch("/api/gif-favorites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gif }),
      })
    : apiFetch(`/api/gif-favorites/${encodeURIComponent(gif.id)}`, { method: "DELETE" });
  void request.catch(() => hydrateGifFavorites());
}

export function toggleFavoriteGif(gif: GifItem): boolean {
  const items = read();
  const index = items.findIndex((item) => item.id === gif.id);
  if (index >= 0) {
    items.splice(index, 1);
    write(items);
    persistRemote(gif, false);
    return false;
  }
  write([gif, ...items]);
  persistRemote(gif, true);
  return true;
}

export function hydrateGifFavorites(): Promise<void> {
  hydratePromise ??= (async () => {
    try {
      const response = await apiFetch("/api/gif-favorites");
      if (!response.ok) return;
      const body = (await response.json()) as { favorites?: GifItem[] };
      const remote = (body.favorites || []).filter(isGifItem);
      const remoteIds = new Set(remote.map((gif) => gif.id));
      const localOnly = read().filter((gif) => !remoteIds.has(gif.id));
      for (const gif of localOnly.slice(0, MAX_FAVORITES)) {
        try {
          await apiFetch("/api/gif-favorites", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ gif }),
          });
        } catch { void 0; }
      }
      const merged = [...remote, ...localOnly].slice(0, MAX_FAVORITES);
      const current = read();
      const same =
        current.length === merged.length &&
        current.every((gif, i) => gif.id === merged[i]?.id);
      if (!same) write(merged);
    } catch { void 0; }
  })();
  return hydratePromise;
}

export function subscribeGifFavorites(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isGifUrl(rawUrl: string): boolean {
  try {
    return /\.gif$/i.test(new URL(rawUrl).pathname);
  } catch {
    return /\.gif($|[?#])/i.test(rawUrl);
  }
}

function hashId(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

/**
 * Builds a favoritable GifItem from a GIF URL already shown in chat (picker
 * sends, Tenor/Giphy embeds, uploaded .gif files). Giphy media URLs carry
 * the same id the picker uses, so a chat-favorited GIF and its picker twin
 * dedupe; other providers key off a stable hash of the canonical URL.
 */
export function gifItemFromChatUrl(rawUrl: string, title?: string): GifItem {
  let provider = "custom";
  let id = "";
  let fileName = "GIF";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.includes("giphy.com")) provider = "giphy";
    else if (parsed.hostname.includes("tenor.com")) provider = "tenor";
    else if (
      parsed.hostname.endsWith("discordapp.com") ||
      parsed.hostname.endsWith("discordapp.net") ||
      parsed.hostname.endsWith("discord.com")
    ) {
      provider = "discord";
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length) {
      try {
        fileName = decodeURIComponent(parts[parts.length - 1]);
      } catch {
        fileName = parts[parts.length - 1];
      }
    }
    const mediaIndex = parts.indexOf("media");
    if (provider === "giphy" && mediaIndex >= 0 && parts[mediaIndex + 1]) {
      id = parts[mediaIndex + 1];
    }
    // Discord attachments: /attachments/<channelId>/<attachmentId>/<file> —
    // the attachment id is stable across signed/unsigned URL variants.
    const attachmentIndex = parts.indexOf("attachments");
    if (provider === "discord" && attachmentIndex >= 0 && parts[attachmentIndex + 2]) {
      id = parts[attachmentIndex + 2];
    }
    if (!id) id = `${provider}-${hashId(parsed.origin + parsed.pathname)}`;
  } catch {
    id = `custom-${hashId(rawUrl)}`;
  }
  return {
    id: id.slice(0, 64),
    title: (title || fileName.replace(/\.[^.]+$/, "") || "GIF").slice(0, 200),
    previewUrl: rawUrl,
    sendUrl: rawUrl,
    sendCandidates: [rawUrl],
    width: 0,
    height: 0,
    provider,
  };
}
