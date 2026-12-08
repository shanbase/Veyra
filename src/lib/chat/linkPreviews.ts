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
      if (!result) setTimeout(() => cache.delete(url), 60_000);
    });
  }
  return pending;
}
