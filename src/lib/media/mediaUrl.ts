import { supabase } from "@/integrations/supabase/client";

import { apiFetch } from '@/lib/api/nativeSession';
import { parseAudioBody, buildAudioBody } from "@/lib/media/voiceMessage";

const CHAT_BUCKETS = ["chat-images", "chat-videos", "chat-voice"];
const DEFAULT_EXPIRES_IN_SECONDS = 60 * 60 * 6; // 6 hours
const signedUrlCache = new Map<string, { url: string; expiresAt: number }>();
const signingRequests = new Map<string, Promise<string>>();

export interface FileMeta {
  url: string;
  name: string;
  size: number;
  mime: string;
}

export interface MusicMeta {
  url: string;
  name: string;
  size: number;
}

function b64urlEncode(s: string): string {
  // unicode-safe
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): string {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeFile(meta: FileMeta): string {
  return `file:${b64urlEncode(JSON.stringify(meta))}`;
}

// Stored media URLs are attacker-controlled (any user can write image_url).
// Only web-safe schemes may reach href/src attributes — javascript:/data:/
// file:/vbscript: would execute or exfiltrate in the app origin.
export function isSafeMediaUrl(url: unknown): url is string {
  if (typeof url !== "string" || !url) return false;
  try {
    const protocol = new URL(url, "https://invalid.local").protocol;
    return protocol === "https:" || protocol === "http:" || protocol === "blob:";
  } catch {
    return false;
  }
}

function sanitizeMetaUrl<T extends { url: string }>(meta: T | null): T | null {
  if (!meta || !isSafeMediaUrl(meta.url)) return null;
  return meta;
}

export function decodeFile(item: string): FileMeta | null {
  if (!item.startsWith("file:")) return null;
  try {
    return sanitizeMetaUrl(JSON.parse(b64urlDecode(item.slice(5))) as FileMeta);
  } catch {
    return null;
  }
}

export function encodeMusic(meta: MusicMeta): string {
  return `music:${b64urlEncode(JSON.stringify(meta))}`;
}

export function decodeMusic(item: string): MusicMeta | null {
  if (!item.startsWith("music:")) return null;
  try {
    return sanitizeMetaUrl(JSON.parse(b64urlDecode(item.slice(6))) as MusicMeta);
  } catch {
    return null;
  }
}

export interface StickerMeta {
  url: string;
  name: string;
  server_id: string;
}

// Stickers are server expressions sent as attachments: the canonical object
// URL rides in a `sticker:` ref so anyone with server access can re-validate
// membership server-side, and the client signs it like other chat media.
export function encodeSticker(meta: StickerMeta): string {
  return `sticker:${b64urlEncode(JSON.stringify(meta))}`;
}

export function decodeSticker(item: string): StickerMeta | null {
  if (!item.startsWith("sticker:")) return null;
  try {
    const meta = JSON.parse(b64urlDecode(item.slice(8))) as StickerMeta;
    if (!meta || typeof meta.url !== "string" || typeof meta.name !== "string" || typeof meta.server_id !== "string") return null;
    return sanitizeMetaUrl(meta);
  } catch {
    return null;
  }
}

function parseStorageUrl(url: string): { bucket: string; path: string } | null {
  try {
    const u = new URL(url);
    const m = u.pathname.match(
      /\/storage\/v1\/object\/(?:public\/|sign\/|authenticated\/)?([^/]+)\/(.+)$/
    );
    if (!m) return null;
    const bucket = decodeURIComponent(m[1]);
    if (!CHAT_BUCKETS.includes(bucket)) return null;
    const path = decodeURIComponent(m[2]);
    return { bucket, path };
  } catch {
    return null;
  }
}

// Self-hosted bucket API object URLs look like
// http://<host>:<port>/b/<bucket>/<key> (or https://<app>.go.altare.global/b/...).
// Chat buckets are private there too — these URLs are canonical identifiers
// that /api/storage/chat-read swaps for presigned GETs, same as Supabase.
function parseBucketStorageUrl(url: string): { bucket: string; path: string } | null {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/^\/b\/(chat-images|chat-videos|chat-voice)\/(.+)$/);
    if (!m) return null;
    const path = decodeURIComponent(m[2]);
    return path ? { bucket: m[1], path } : null;
  } catch {
    return null;
  }
}

export async function signChatUrl(
  url: string,
  expiresIn: number = DEFAULT_EXPIRES_IN_SECONDS
): Promise<string> {
  if (!isSafeMediaUrl(url)) return "";
  const parsed = parseStorageUrl(url) || parseBucketStorageUrl(url);
  if (!parsed) return url;
  const cached = signedUrlCache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  const inFlight = signingRequests.get(url);
  if (inFlight) return inFlight;

  const request = (async () => {
    // One retry: a transient chat-read failure must not strand the image on
    // the raw storage URL, which 403s for private chat buckets.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await apiFetch('/api/storage/chat-read', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bucket: parsed.bucket, path: parsed.path }),
        });
        const result = await response.json() as { url?: string; expiresIn?: number };
        if (response.ok && result.url) {
          // Honor the server's real lifetime (presigned GETs live ~1h) —
          // caching them for the 6h default would hand out dead links.
          storeSignedUrl(url, result.url, result.expiresIn ?? expiresIn);
          return result.url;
        }
      } catch {
        // fall through to retry / raw-URL fallback
      }
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 800));
    }
    return url;
  })();
  signingRequests.set(url, request);
  try {
    return await request;
  } finally {
    if (signingRequests.get(url) === request) signingRequests.delete(url);
  }
}

function storeSignedUrl(url: string, signedUrl: string, expiresIn: number) {
  if (signedUrlCache.size >= 500) signedUrlCache.delete(signedUrlCache.keys().next().value!);
  signedUrlCache.set(url, { url: signedUrl, expiresAt: Date.now() + expiresIn * 1000 - 60_000 });
}

// Pull every raw storage URL out of a serialized message media payload so a
// whole page of messages can be signed with a single API request.
export function collectMediaUrls(serialized: string | null | undefined): string[] {
  if (!serialized) return [];
  let arr: string[];
  try {
    const parsed = JSON.parse(serialized);
    arr = Array.isArray(parsed) ? parsed : [serialized];
  } catch {
    arr = [serialized];
  }
  const urls: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    if (item.startsWith("audio:")) {
      const without = item.slice(6);
      const lastColon = without.lastIndexOf(":");
      urls.push(lastColon > 0 ? without.slice(0, lastColon) : without);
    } else if (item.startsWith("video:")) {
      urls.push(item.slice(6));
    } else if (item.startsWith("music:")) {
      const meta = decodeMusic(item);
      if (meta) urls.push(meta.url);
    } else if (item.startsWith("file:")) {
      const meta = decodeFile(item);
      if (meta) urls.push(meta.url);
    } else if (item.startsWith("sticker:")) {
      const meta = decodeSticker(item);
      if (meta) urls.push(meta.url);
    } else if (!item.startsWith("expired:")) {
      urls.push(item);
    }
  }
  return urls;
}

export interface SavableMedia {
  url: string;
  kind: "image" | "video";
}

/**
 * First image/video attachment in a serialized message media payload —
 * the target for the message menu's Save item. Plain refs are images
 * (GIFs included), `video:` refs are videos, stickers count as images.
 * Audio, music, generic files, and expired placeholders are not savable
 * here and yield null when they are the only attachments.
 */
export function firstSavableMedia(serialized: string | null | undefined): SavableMedia | null {
  if (!serialized) return null;
  let arr: string[];
  try {
    const parsed = JSON.parse(serialized);
    arr = Array.isArray(parsed) ? parsed : [serialized];
  } catch {
    arr = [serialized];
  }
  for (const item of arr) {
    if (typeof item !== "string" || !item) continue;
    if (item.startsWith("video:")) {
      const url = item.slice(6);
      if (url) return { url, kind: "video" };
    } else if (item.startsWith("sticker:")) {
      const meta = decodeSticker(item);
      if (meta) return { url: meta.url, kind: "image" };
    } else if (
      !item.startsWith("audio:") &&
      !item.startsWith("music:") &&
      !item.startsWith("file:") &&
      !item.startsWith("expired:")
    ) {
      return { url: item, kind: "image" };
    }
  }
  return null;
}

// Signs many chat media URLs in one request. Afterwards signChatUrl /
// signMessageMedia resolve instantly from the cache for these URLs.
export async function prefetchChatUrls(urls: string[]) {
  const pending = [...new Set(urls)]
    .map((url) => ({ url, parsed: parseStorageUrl(url) || parseBucketStorageUrl(url) }))
    .filter((entry): entry is { url: string; parsed: { bucket: string; path: string } } => Boolean(entry.parsed))
    .filter(({ url }) => {
      const cached = signedUrlCache.get(url);
      return !cached || cached.expiresAt <= Date.now();
    });
  if (!pending.length) return;
  for (let i = 0; i < pending.length; i += 50) {
    const chunk = pending.slice(i, i + 50);
    try {
      const response = await apiFetch('/api/storage/chat-read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: chunk.map(({ parsed }) => parsed) }),
      });
      const result = await response.json() as { urls?: Record<string, string>; expiresIn?: number };
      if (!response.ok || !result.urls) continue;
      for (const { url, parsed } of chunk) {
        const signed = result.urls[`${parsed.bucket}/${parsed.path}`];
        if (signed) storeSignedUrl(url, signed, result.expiresIn ?? DEFAULT_EXPIRES_IN_SECONDS);
      }
    } catch {
      // Individual signChatUrl calls still work as a fallback.
    }
  }
}

export async function signMessageMedia(
  serialized: string | null | undefined
): Promise<string | null> {
  if (!serialized) return serialized ?? null;
  let arr: string[];
  try {
    const parsed = JSON.parse(serialized);
    arr = Array.isArray(parsed) ? parsed : [serialized];
  } catch {
    arr = [serialized];
  }

  const signed = await Promise.all(
    arr.map(async (item) => {
      if (item.startsWith("audio:")) {
        const parsed = parseAudioBody(item.slice(6));
        const newUrl = await signChatUrl(parsed.url);
        return `audio:${buildAudioBody(newUrl, parsed.duration, parsed.peaks)}`;
      }
      if (item.startsWith("video:")) {
        const rawUrl = item.slice(6);
        const newUrl = await signChatUrl(rawUrl);
        return `video:${newUrl}`;
      }
      if (item.startsWith("music:")) {
        const meta = decodeMusic(item);
        if (!meta) return item;
        return encodeMusic({ ...meta, url: await signChatUrl(meta.url) });
      }
      if (item.startsWith("file:")) {
        const meta = decodeFile(item);
        if (!meta) return item;
        return encodeFile({ ...meta, url: await signChatUrl(meta.url) });
      }
      if (item.startsWith("sticker:")) {
        const meta = decodeSticker(item);
        if (!meta) return item;
        return encodeSticker({ ...meta, url: await signChatUrl(meta.url) });
      }
      if (item.startsWith("expired:")) {
        return item;
      }
      return await signChatUrl(item);
    })
  );

  return JSON.stringify(signed);
}

