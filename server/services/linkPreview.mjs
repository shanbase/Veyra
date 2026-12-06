import dns from 'node:dns/promises';
import { redisGetJson, redisSetJson } from './redis.mjs';

// Server-side link unfurling for Discord-style preview cards. The client
// never fetches arbitrary URLs (CORS + SSRF); it asks this endpoint, which
// validates the target, fetches with a tight timeout/size cap, extracts
// OpenGraph/Twitter metadata, and caches the result in Redis.

const CACHE_TTL_SECONDS = 24 * 3600;
const FETCH_TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 3;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_IMAGE_URL = 2048;

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);
const BLOCKED_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa'];

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function isPrivateIpv6(ip) {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  // IPv4-mapped IPv6 (::ffff:127.0.0.1 etc.)
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIpv4(mapped[1]);
  return false;
}

function isPrivateIp(ip) {
  return ip.includes(':') ? isPrivateIpv6(ip) : isPrivateIpv4(ip);
}

// Validates scheme + hostname shape, then resolves DNS and rejects targets
// that point at private/loopback/link-local space (SSRF guard — a public
// hostname resolving to 169.254.169.254 would otherwise hit cloud metadata).
async function assertPublicHttpUrl(rawUrl, depth = 0) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http(s) links are supported.');
  if (url.username || url.password) throw new Error('URLs with credentials are not allowed.');
  const host = url.hostname.toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new Error('This host is not allowed.');
  }
  // IP literals skip DNS — check them directly.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    if (isPrivateIp(host)) throw new Error('This host is not allowed.');
    return url;
  }
  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('Could not resolve host.');
  }
  if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error('This host is not allowed.');
  }
  return url;
}

async function fetchFollowingRedirects(url, redirectsLeft) {
  const response = await fetch(url, {
    redirect: 'manual',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent': 'VeyraLinkPreview/1.0 (+https://veyra.app; link preview bot)',
      'Accept': 'text/html,application/xhtml+xml',
    },
  });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get('location');
    if (!location || redirectsLeft <= 0) throw new Error('Too many redirects.');
    const next = await assertPublicHttpUrl(new URL(location, url).toString());
    return fetchFollowingRedirects(next, redirectsLeft - 1);
  }
  if (!response.ok) throw new Error(`Fetch failed (${response.status}).`);
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('html') && !contentType.includes('text')) {
    throw new Error('Not an HTML page.');
  }
  // Stream with a hard byte cap so a huge page can't exhaust memory.
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty response.');
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_HTML_BYTES) { await reader.cancel(); break; }
    chunks.push(value);
  }
  const html = new TextDecoder('utf-8').decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
  return { html, finalUrl: url.toString(), contentType };
}

function decodeEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .trim();
}

function metaContent(html, property) {
  // <meta property="og:title" content="..."> — attribute order varies, so
  // match the tag then pull both attributes out of it.
  const tagRe = /<meta\s[^>]*>/gi;
  let match;
  while ((match = tagRe.exec(html))) {
    const tag = match[0];
    const keyMatch = tag.match(/(?:property|name)=["']([^"']+)["']/i);
    if (!keyMatch || keyMatch[1].toLowerCase() !== property.toLowerCase()) continue;
    const contentMatch = tag.match(/content=["']([^"']*)["']/i);
    if (contentMatch) return decodeEntities(contentMatch[1]);
  }
  return null;
}

function titleTag(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? decodeEntities(match[1].replace(/\s+/g, ' ')) : null;
}

function absolutize(href, base) {
  if (!href) return null;
  try {
    const url = new URL(decodeEntities(href), base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString().slice(0, MAX_IMAGE_URL);
  } catch {
    return null;
  }
}

export async function getLinkPreview(rawUrl) {
  const key = `veyra:v1:linkprev:${String(rawUrl).slice(0, 500)}`;
  const cached = await redisGetJson(key);
  if (cached && typeof cached === 'object') return cached;

  const startUrl = await assertPublicHttpUrl(String(rawUrl));
  const { html, finalUrl } = await fetchFollowingRedirects(startUrl, MAX_REDIRECTS);

  // Only parse the head-ish portion — OG tags live there and it keeps regex
  // work bounded on pathological pages.
  const head = html.slice(0, 256 * 1024);
  const title = metaContent(head, 'og:title') || titleTag(head);
  const description = metaContent(head, 'og:description') || metaContent(head, 'description');
  const image = absolutize(metaContent(head, 'og:image') || metaContent(head, 'og:image:url') || metaContent(head, 'twitter:image'), finalUrl);
  const siteName = metaContent(head, 'og:site_name');
  let siteHost = null;
  try { siteHost = new URL(finalUrl).hostname.replace(/^www\./, ''); } catch { /* keep null */ }

  if (!title && !description && !image) {
    // Cache negative results briefly so dead/JS-only pages don't refetch per render.
    const negative = { url: finalUrl, title: null, description: null, image: null, site_name: siteHost };
    await redisSetJson(key, negative, 3600);
    return negative;
  }

  const preview = {
    url: finalUrl,
    title: (title || siteHost || finalUrl).slice(0, 300),
    description: description ? description.slice(0, 500) : null,
    image,
    site_name: (siteName || siteHost || '').slice(0, 100) || null,
  };
  await redisSetJson(key, preview, CACHE_TTL_SECONDS);
  return preview;
}
