// GIPHY GIF search for the chat composer. Set VITE_GIPHY_API_KEY at build
// time for a production key; the public beta key is the fallback so the
// picker works out of the box (rate-limited).
//
// The beta key is heavily rate-limited, so every response is cached
// (in-memory + sessionStorage) — picker reopens and repeated searches cost
// zero API calls within the TTL windows.

const API_KEY =
  (import.meta.env.VITE_GIPHY_API_KEY as string | undefined)?.trim() ||
  "dc6zaTOxFJmzC";
const BASE_URL = "https://api.giphy.com/v1/gifs";
const PAGE_SIZE = 24;

export interface GifItem {
  id: string;
  title: string;
  /** Small preview used in the picker grid. */
  previewUrl: string;
  /** Full animated GIF fetched and re-uploaded to chat storage on send. */
  sendUrl: string;
  /** Ordered download fallbacks — downloadGif() walks these until one works. */
  sendCandidates: string[];
  width: number;
  height: number;
}

interface GiphyImageAsset {
  url?: string;
  width?: string;
  height?: string;
}

interface GiphyImages {
  fixed_width_small?: GiphyImageAsset;
  fixed_width?: GiphyImageAsset;
  downsized_small?: GiphyImageAsset;
  downsized?: GiphyImageAsset;
  downsized_medium?: GiphyImageAsset;
  original?: GiphyImageAsset;
}

interface GiphyGif {
  id?: string;
  title?: string;
  images?: GiphyImages;
}

// --- Response cache -------------------------------------------------------
// Trending changes slowly; search results are keyed by normalized query.
// sessionStorage survives picker close/reopen and tab restores within the
// session; the in-memory map covers the common case with zero serialization.

const CACHE_TTL = {
  trending: 10 * 60 * 1000,
  search: 5 * 60 * 1000,
} as const;
const CACHE_MAX_ENTRIES = 40;
const SESSION_PREFIX = "veyra:gif-cache:v1:";

interface CacheEntry {
  at: number;
  ttl: number;
  items: GifItem[];
}

const memoryCache = new Map<string, CacheEntry>();

function cacheKey(endpoint: "search" | "trending", params: Record<string, string>): string {
  if (endpoint === "trending") return "trending";
  return `search:${(params.q || "").trim().toLowerCase()}`;
}

function readSessionCache(key: string): CacheEntry | null {
  try {
    const raw = sessionStorage.getItem(SESSION_PREFIX + key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as CacheEntry;
    if (!entry || typeof entry.at !== "number" || !Array.isArray(entry.items)) return null;
    if (Date.now() - entry.at > entry.ttl) return null;
    return entry;
  } catch {
    return null;
  }
}

function writeSessionCache(key: string, entry: CacheEntry) {
  try {
    sessionStorage.setItem(SESSION_PREFIX + key, JSON.stringify(entry));
    // Bound sessionStorage growth — drop oldest keys beyond the cap.
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k?.startsWith(SESSION_PREFIX)) keys.push(k);
    }
    if (keys.length > CACHE_MAX_ENTRIES) {
      keys.sort();
      for (const k of keys.slice(0, keys.length - CACHE_MAX_ENTRIES)) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Storage full/unavailable — memory cache still works.
  }
}

function getCached(endpoint: "search" | "trending", params: Record<string, string>): GifItem[] | null {
  const key = cacheKey(endpoint, params);
  const mem = memoryCache.get(key);
  if (mem && Date.now() - mem.at <= mem.ttl) return mem.items;
  const stored = readSessionCache(key);
  if (stored) {
    memoryCache.set(key, stored);
    return stored.items;
  }
  return null;
}

function setCached(endpoint: "search" | "trending", params: Record<string, string>, items: GifItem[]) {
  const key = cacheKey(endpoint, params);
  const entry: CacheEntry = {
    at: Date.now(),
    ttl: endpoint === "trending" ? CACHE_TTL.trending : CACHE_TTL.search,
    items,
  };
  if (memoryCache.size >= CACHE_MAX_ENTRIES) {
    memoryCache.delete(memoryCache.keys().next().value!);
  }
  memoryCache.set(key, entry);
  writeSessionCache(key, entry);
}

// --- Rendition selection ----------------------------------------------------

// Ordered send candidates, smallest reasonable first. `downsized` (320px)
// is the chat-appropriate size; larger renditions are fallbacks for the rare
// GIF that lacks it. This roughly halves upload size vs the old
// downsized_medium (480px) primary.
function sendCandidatesFor(images: GiphyImages): string[] {
  const urls = [
    images.downsized?.url,
    images.downsized_small?.url,
    images.fixed_width?.url,
    images.downsized_medium?.url,
    images.original?.url,
  ];
  return [...new Set(urls.filter((u): u is string => Boolean(u)))];
}

function toGifItem(gif: GiphyGif): GifItem | null {
  const images = gif.images;
  const candidates = images ? sendCandidatesFor(images) : [];
  const sendUrl = candidates[0];
  if (!gif.id || !sendUrl) return null;
  const preview = images?.fixed_width_small || images?.fixed_width;
  const dims = images?.downsized || images?.downsized_medium || images?.original;
  return {
    id: gif.id,
    title: gif.title || "GIF",
    previewUrl: preview?.url || sendUrl,
    sendUrl,
    sendCandidates: candidates,
    width: parseInt(dims?.width || "0", 10) || 0,
    height: parseInt(dims?.height || "0", 10) || 0,
  };
}

async function fetchGifs(
  endpoint: "search" | "trending",
  params: Record<string, string> = {},
): Promise<GifItem[]> {
  const cached = getCached(endpoint, params);
  if (cached) return cached;

  const url = new URL(`${BASE_URL}/${endpoint}`);
  url.searchParams.set("api_key", API_KEY);
  url.searchParams.set("limit", String(PAGE_SIZE));
  url.searchParams.set("rating", "pg-13");
  url.searchParams.set("lang", "en");
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`GIF search failed (${response.status}).`);
  }
  const payload = (await response.json()) as { data?: GiphyGif[] };
  const items = (payload.data || [])
    .map(toGifItem)
    .filter((item): item is GifItem => item !== null);
  setCached(endpoint, params, items);
  return items;
}

export function searchGifs(query: string): Promise<GifItem[]> {
  return fetchGifs("search", { q: query });
}

export function fetchTrendingGifs(): Promise<GifItem[]> {
  return fetchGifs("trending");
}

/**
 * Downloads a GIF for upload, walking sendCandidates until one responds with
 * image bytes. GIPHY occasionally times out on individual renditions — the
 * fallback chain turns those into successes instead of failed sends.
 */
export async function downloadGif(gif: GifItem): Promise<File> {
  const candidates = gif.sendCandidates?.length ? gif.sendCandidates : [gif.sendUrl];
  let lastError: unknown = null;
  for (const candidate of candidates) {
    try {
      const response = await fetch(candidate);
      if (!response.ok) throw new Error(`Download failed (${response.status}).`);
      const blob = await response.blob();
      const type = blob.type.startsWith("image/") ? blob.type : "image/gif";
      if (!blob.size) throw new Error("Download returned an empty file.");
      return new File([blob], `${gif.id}.gif`, { type });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Could not download the GIF.");
}
