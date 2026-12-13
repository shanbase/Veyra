import { apiFetch } from "@/lib/api/nativeSession";

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  image_width?: number | null;
  image_height?: number | null;
  icon?: string | null;
  site_name: string | null;
  author?: string | null;
  media_type?: string | null;
  video?: string | null;
  server_card?: {
    server_id: string;
    name: string;
    icon_url: string | null;
    banner_url: string | null;
    banner_gradient: string | null;
    description: string | null;
    is_verified?: boolean;
    member_count: number;
    expired: boolean;
  } | null;
  error?: string;
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function trimTrailingPunctuation(url: string): string {
  let result = url;
  while (result.length > 0) {
    const last = result[result.length - 1];
    if (CLOSERS[last]) {
      const opens = result.split(CLOSERS[last]).length - 1;
      const closes = result.split(last).length - 1;
      if (closes > opens) {
        result = result.slice(0, -1);
        continue;
      }
      break;
    }
    if ("'\"”’>.,;:!?".includes(last)) {
      result = result.slice(0, -1);
      continue;
    }
    break;
  }
  return result;
}

export function extractLinks(content: string | null | undefined, max = 2): string[] {
  if (!content) return [];
  const withoutCode = content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ");
  const seen = new Set<string>();
  const links: string[] = [];
  for (const match of withoutCode.matchAll(URL_RE)) {
    let url = trimTrailingPunctuation(match[0]);
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      url = parsed.toString();
    } catch {
      continue;
    }
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(url);
    if (links.length >= max) break;
  }
  return links;
}

export function isGifPageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (/\.gif$/i.test(parsed.pathname)) return true;
    const host = parsed.hostname.replace(/^www\./, "");
    if (host === "tenor.com" && parsed.pathname.startsWith("/view/")) return true;
    if (host === "giphy.com" && parsed.pathname.startsWith("/gifs/")) return true;
    if (host === "klipy.com" && (parsed.pathname.startsWith("/gifs/") || parsed.pathname.startsWith("/stickers/"))) return true;
    return false;
  } catch {
    return false;
  }
}

function plainImageRefs(imageUrl: string | null | undefined): string[] {
  if (!imageUrl) return [];
  let items: unknown[] = [];
  try {
    const parsed = JSON.parse(imageUrl);
    items = Array.isArray(parsed) ? parsed : [imageUrl];
  } catch {
    items = [imageUrl];
  }
  return items.filter(
    (item): item is string =>
      typeof item === "string" && !/^(video|audio|music|file|sticker|expired):/.test(item),
  );
}

function singleGifLink(content: string): string | null {
  const links = extractLinks(content, 2);
  if (links.length !== 1 || content.trim() !== links[0]) return null;
  return isGifPageUrl(links[0]) ? links[0] : null;
}

/**
 * True when a message is nothing but a GIF: either its content is a single
 * Tenor/Giphy/direct-GIF link, or it has one image attachment and no text.
 * Callers hide the raw link text (embed shows the GIF) and copy the GIF
 * link instead of message text.
 */
export function isGifOnlyMessage(message: {
  content?: string | null;
  image_url?: string | null;
}): boolean {
  const content = (message.content || "").trim();
  if (content) return singleGifLink(content) !== null;
  return plainImageRefs(message.image_url).length === 1;
}

/** Resolves the direct GIF URL to copy for a GIF-only message, else null. */
export async function resolveGifCopyUrl(message: {
  content?: string | null;
  image_url?: string | null;
}): Promise<string | null> {
  const content = (message.content || "").trim();
  if (!content) {
    const refs = plainImageRefs(message.image_url);
    if (refs.length !== 1) return null;
    const { signChatUrl } = await import("@/lib/media/mediaUrl");
    const signed = await signChatUrl(refs[0]).catch(() => "");
    return signed || refs[0];
  }
  const link = singleGifLink(content);
  if (!link) return null;
  const preview = await fetchLinkPreview(link).catch(() => null);
  return preview?.image || link;
}

const cache = new Map<string, Promise<LinkPreview | null>>();

export function fetchLinkPreview(url: string): Promise<LinkPreview | null> {
  let pending = cache.get(url);
  if (!pending) {
    pending = apiFetch(`/api/link-preview?url=${encodeURIComponent(url)}`)
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as LinkPreview;
        if (!data.title && !data.description && !data.image) return null;
        return data;
      })
      .catch(() => null);
    cache.set(url, pending);
    while (cache.size > 200) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined || oldest === url) break;
      cache.delete(oldest);
    }
    pending.then((result) => {
      // Failures retry soon; server invite cards go stale fast (member
      // counts, icon/banner changes), so refetch those after a minute too.
      if (!result || result.server_card) setTimeout(() => cache.delete(url), 60_000);
    });
  }
  return pending;
}
