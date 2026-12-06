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

// Pull unique http(s) links out of message text. Code spans/blocks are
// stripped first so ```https://example.com``` doesn't unfurl, and trailing
// punctuation that hugs the URL in prose is trimmed.
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

// Strips trailing prose punctuation, but a closer that balances an opener
// inside the URL (wikipedia.org/wiki/Foo_(bar)) is kept.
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
    // Balanced-paren URLs like wikipedia.org/wiki/Foo_(bar) keep their parens.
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

// Module-level cache so scrolling/re-rendering doesn't refetch previews.
const cache = new Map<string, Promise<LinkPreview | null>>();

export function fetchLinkPreview(url: string): Promise<LinkPreview | null> {
  let pending = cache.get(url);
  if (!pending) {
    pending = apiFetch(`/api/link-preview?url=${encodeURIComponent(url)}`)
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as LinkPreview;
        // Soft-empty responses (blocked host, dead page) render nothing.
        if (!data.title && !data.description && !data.image) return null;
        return data;
      })
      .catch(() => null);
    cache.set(url, pending);
    // Bound growth: drop oldest entries once the session cache passes 200.
    while (cache.size > 200) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined || oldest === url) break;
      cache.delete(oldest);
    }
    // Don't cache failures forever — evict rejected/null results after a bit.
    pending.then((result) => {
      if (!result) setTimeout(() => cache.delete(url), 60_000);
    });
  }
  return pending;
}
