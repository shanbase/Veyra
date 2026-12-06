import { apiFetch } from "@/lib/api/nativeSession";

export interface LinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  site_name: string | null;
  error?: string;
}

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

// Pull unique http(s) links out of message text. Code spans/blocks are
// stripped first so ```https://example.com``` doesn't unfurl, and trailing
// punctuation that hugs the URL in prose is trimmed.
export function extractLinks(content: string | null | undefined, max = 2): string[] {
  if (!content) return [];
  const withoutCode = content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ");
  const seen = new Set<string>();
  const links: string[] = [];
  for (const match of withoutCode.matchAll(URL_RE)) {
    let url = match[0].replace(/[),.;:!?\]}>'"”’]+$/g, "");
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
    // Don't cache failures forever — evict rejected/null results after a bit.
    pending.then((result) => {
      if (!result) setTimeout(() => cache.delete(url), 60_000);
    });
  }
  return pending;
}
