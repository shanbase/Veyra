import dns from 'node:dns/promises';
import { redisGetJson, redisSetJson } from './redis.mjs';

// Server-side link unfurling for Discord-style preview cards. The client
// never fetches arbitrary URLs (CORS + SSRF); it asks this endpoint, which
// validates the target, fetches with a tight timeout/size cap, extracts
// OpenGraph/Twitter metadata, and caches the result in Redis.

const CACHE_TTL_SECONDS = 24 * 3600;
const NEGATIVE_TTL_SECONDS = 3600;
const FETCH_TIMEOUT_MS = 6000;
const OEMBED_TIMEOUT_MS = 3000;
const MAX_REDIRECTS = 3;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_JSON_BYTES = 128 * 1024;
const MAX_IMAGE_URL = 2048;
const MEMORY_CACHE_LIMIT = 500;

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);
const BLOCKED_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa'];

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'ogg', 'oga', 'wav', 'm4a', 'flac', 'opus']);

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

// Bounded in-memory cache used when Redis is not configured (and as a hot
// layer in front of it). Oldest entry is evicted past the limit.
const memoryCache = new Map();
function memoryGet(key) {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (entry.expires <= Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  return entry.value;
}
function memorySet(key, value, ttlSeconds) {
  if (memoryCache.has(key)) memoryCache.delete(key);
  memoryCache.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
  while (memoryCache.size > MEMORY_CACHE_LIMIT) {
    memoryCache.delete(memoryCache.keys().next().value);
  }
}

// Fetches with manual redirect handling (each hop re-validated), a hard
// timeout covering the body read, and a hard byte cap so a huge or
// slow-dripping page can't exhaust memory/time.
async function fetchCapped(startUrl, { timeoutMs = FETCH_TIMEOUT_MS, maxBytes = MAX_HTML_BYTES, acceptHeader = 'text/html,application/xhtml+xml' } = {}) {
  let url = startUrl;
  for (let redirects = 0; ; redirects++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'VeyraLinkPreview/1.0 (+https://veyra.app; link preview bot)',
          'Accept': acceptHeader,
        },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location || redirects >= MAX_REDIRECTS) throw new Error('Too many redirects.');
        url = await assertPublicHttpUrl(new URL(location, url).toString());
        continue;
      }
      if (!response.ok) throw new Error(`Fetch failed (${response.status}).`);
      const contentType = response.headers.get('content-type') || '';
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Empty response.');
      const chunks = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > maxBytes) { await reader.cancel(); break; }
        chunks.push(value);
      }
      return { bytes: Buffer.concat(chunks.map((c) => Buffer.from(c))), finalUrl: url.toString(), contentType };
    } finally {
      clearTimeout(timer);
    }
  }
}

// Decodes using the response charset when present, else sniffs a meta
// charset declaration in the first chunk, else UTF-8.
export function decodeHtmlBytes(bytes, contentType = '') {
  let label = (String(contentType).match(/charset=([\w-]+)/i) || [])[1];
  if (!label) {
    const sniff = bytes.subarray(0, 2048).toString('latin1');
    label = (sniff.match(/<meta[^>]*charset=["']?([\w-]+)/i) || [])[1]
      || (sniff.match(/charset=["']?([\w-]+)/i) || [])[1];
  }
  try {
    return new TextDecoder(label || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', minus: '−',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  copy: '©', reg: '®', trade: '™', deg: '°', middot: '·', bull: '•',
  dagger: '†', Dagger: '‡', permil: '‰', prime: '′', Prime: '″',
  euro: '€', pound: '£', yen: '¥', cent: '¢', curren: '¤',
  sect: '§', para: '¶', uml: '¨', ordf: 'ª', ordm: 'º',
  iexcl: '¡', iquest: '¿', szlig: 'ß', cedil: '¸', macr: '¯', acute: '´',
  sup1: '¹', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
  igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', eth: 'ð', ntilde: 'ñ',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', thorn: 'þ', yuml: 'ÿ',
};

function decodeEntities(text) {
  return String(text || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X'
        ? parseInt(entity.slice(2), 16)
        : Number(entity.slice(1));
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return match;
      if (code < 32 || code === 127) return ' ';
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return NAMED_ENTITIES[entity] ?? NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  }).trim();
}

function cleanText(text, max) {
  if (!text) return null;
  const cleaned = String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, max) : null;
}

function parseAttrs(tag) {
  const attrs = {};
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`>]+)))?/g;
  let match;
  while ((match = attrRe.exec(tag))) {
    const name = match[1].toLowerCase();
    if (name === 'meta' || name === 'link') continue;
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

function parsePositiveInt(value) {
  const n = Number.parseInt(String(value || ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// One pass over the meta tags: first value wins per key, and every og:image
// candidate is kept with its width/height so the largest can be chosen
// instead of blindly taking the first (often a tiny tracking/logo image).
function parseMetas(html) {
  const metas = new Map();
  const images = [];
  let currentImage = null;
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    let key = attrs.property || attrs.name || null;
    if (!key && attrs.itemprop) key = `itemprop:${attrs.itemprop}`;
    if (!key) continue;
    key = key.toLowerCase();
    const content = attrs.content ?? '';
    if ((key === 'og:image' || key === 'og:image:url' || key === 'og:image:secure_url' || key === 'twitter:image') && content) {
      currentImage = { url: decodeEntities(content), width: null, height: null, source: key === 'twitter:image' ? 'twitter' : 'og' };
      images.push(currentImage);
    } else if (currentImage && key === 'og:image:width') {
      currentImage.width = parsePositiveInt(content);
    } else if (currentImage && key === 'og:image:height') {
      currentImage.height = parsePositiveInt(content);
    }
    if (content && !metas.has(key)) metas.set(key, decodeEntities(content));
  }
  return { metas, images };
}

function pickImage(images, base) {
  const og = images.filter((img) => img.source === 'og');
  const pool = og.length ? og : images;
  if (!pool.length) return { image: null, width: null, height: null };
  const area = (img) => (img.width || 0) * (img.height || 0);
  const ranked = [...pool].sort((a, b) => area(b) - area(a));
  for (const candidate of ranked) {
    const absolute = absolutize(candidate.url, base);
    if (absolute) return { image: absolute, width: candidate.width, height: candidate.height };
  }
  return { image: null, width: null, height: null };
}

// Many article/video pages carry complete metadata only in JSON-LD. Used as
// a fallback layer under OpenGraph/Twitter tags, never above them.
function jsonLdFields(html) {
  const out = {};
  const textOf = (value) => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.length ? textOf(value[0]) : null;
    if (value && typeof value === 'object') return textOf(value.name || value.url || value.contentUrl || null);
    return null;
  };
  const imageOf = (value) => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.length ? imageOf(value[0]) : null;
    if (value && typeof value === 'object') return value.url || value.contentUrl || null;
    return null;
  };
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let parsed;
    try {
      parsed = JSON.parse(match[1].trim().slice(0, 65536));
    } catch {
      continue;
    }
    const nodes = [];
    const collect = (value) => {
      if (Array.isArray(value)) value.forEach(collect);
      else if (value && typeof value === 'object') {
        nodes.push(value);
        if (Array.isArray(value['@graph'])) value['@graph'].forEach(collect);
      }
    };
    collect(parsed);
    for (const node of nodes) {
      if (!out.title) out.title = textOf(node.headline || node.name || null);
      if (!out.description) out.description = textOf(node.description || null);
      if (!out.image) out.image = imageOf(node.image || null);
      if (!out.author) out.author = textOf(node.author || null);
      if (!out.site_name) out.site_name = textOf(node.publisher || null);
      if (!out.type) out.type = Array.isArray(node['@type']) ? node['@type'].join(',') : node['@type'] || null;
    }
  }
  return out;
}

function absolutizeIcon(href, base) {
  if (!href) return null;
  const decoded = decodeEntities(href);
  // Inline data-URI icons are common (and safe in an <img>); cap the size.
  if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(decoded)) {
    return decoded.length <= 65536 ? decoded : null;
  }
  return absolutize(decoded, base);
}

function parseIcon(html, base) {
  let icon = null;
  let apple = null;
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    if (!attrs.href || !attrs.rel) continue;
    const rel = attrs.rel.toLowerCase().split(/\s+/);
    if (!icon && rel.includes('icon')) icon = attrs.href;
    if (!apple && rel.includes('apple-touch-icon')) apple = attrs.href;
    if (icon && apple) break;
  }
  const declared = absolutizeIcon(icon, base) || absolutizeIcon(apple, base);
  if (declared) return declared;
  try {
    return new URL('/favicon.ico', base).toString();
  } catch {
    return null;
  }
}

function titleTag(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? decodeEntities(match[1].replace(/<[^>]*>/g, ' ')) : null;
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

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function deriveMediaType(metas, ldType) {
  const ogType = (metas.get('og:type') || '').toLowerCase();
  const card = (metas.get('twitter:card') || '').toLowerCase();
  const ld = String(ldType || '').toLowerCase();
  if (ogType.startsWith('video') || card === 'player' || ld.includes('videoobject')) return 'video';
  if (ogType.startsWith('music') || ld.includes('musicalbum') || ld.includes('musicrecording') || ld.includes('audioobject')) return 'music';
  if (ogType === 'article' || ogType === 'profile' || ogType === 'book'
    || ld.includes('article') || ld.includes('blogposting') || ld.includes('newsarticle')) return 'article';
  return 'website';
}

export function parseLinkPreviewHtml(html, finalUrl) {
  const siteHost = hostnameOf(finalUrl);
  // Parse the whole fetched document (already byte-capped at 512 KB) — OG
  // and JSON-LD blocks occasionally sit past the old 256 KB head slice.
  const doc = String(html || '');
  const { metas, images } = parseMetas(doc);
  const ld = jsonLdFields(doc);
  const meta = (...keys) => {
    for (const key of keys) {
      const value = metas.get(key);
      if (value) return value;
    }
    return null;
  };

  const title = cleanText(
    meta('og:title', 'twitter:title', 'itemprop:name') || (ld.title ? decodeEntities(ld.title) : null) || titleTag(doc),
    300,
  );
  const description = cleanText(
    meta('og:description', 'twitter:description', 'description', 'itemprop:description') || (ld.description ? decodeEntities(ld.description) : null),
    500,
  );
  const picked = pickImage(images, finalUrl);
  const ldImage = !picked.image && ld.image ? absolutize(decodeEntities(ld.image), finalUrl) : null;
  const author = cleanText(
    meta('article:author', 'author', 'itemprop:author') || (ld.author ? decodeEntities(ld.author) : null),
    120,
  );
  const siteName = cleanText(meta('og:site_name') || (ld.site_name ? decodeEntities(ld.site_name) : null) || siteHost, 100);
  const video = absolutize(meta('og:video:url', 'og:video') || '', finalUrl);
  const mediaType = deriveMediaType(metas, ld.type);

  const hasContent = Boolean(title || description || picked.image || ldImage);
  return {
    url: finalUrl,
    title: hasContent ? (title || siteHost || finalUrl).slice(0, 300) : null,
    description,
    image: picked.image || ldImage,
    image_width: picked.image ? picked.width : null,
    image_height: picked.image ? picked.height : null,
    icon: parseIcon(doc, finalUrl),
    site_name: siteName,
    author,
    media_type: mediaType,
    video,
  };
}

// oEmbed (discovered link or known providers) fills in the author/channel
// that OG tags usually omit — e.g. the YouTube channel name for a watch link.
function findOEmbedUrl(html, finalUrl) {
  let fallback = null;
  for (const match of String(html || '').matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    const rel = (attrs.rel || '').toLowerCase().split(/\s+/);
    const type = (attrs.type || '').toLowerCase();
    if (!rel.includes('alternate') || !type.includes('oembed') || !attrs.href) continue;
    const absolute = absolutize(attrs.href, finalUrl);
    if (!absolute) continue;
    if (type.includes('json')) return absolute;
    if (!fallback) fallback = absolute;
  }
  return fallback;
}

function knownOEmbedUrl(finalUrl) {
  const host = hostnameOf(finalUrl) || '';
  const isYoutube = ['youtube.com', 'm.youtube.com', 'youtu.be', 'youtube-nocookie.com'].includes(host);
  if (isYoutube) return `https://www.youtube.com/oembed?url=${encodeURIComponent(finalUrl)}&format=json`;
  if (host === 'vimeo.com') return `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(finalUrl)}`;
  return null;
}

export function mergeOEmbedPreview(preview, data) {
  if (!data || typeof data !== 'object') return preview;
  const title = cleanText(data.title ? decodeEntities(String(data.title)) : null, 300);
  const fallbackTitle = !preview.title || preview.title === preview.site_name || preview.title === preview.url;
  const provider = cleanText(data.provider_name ? String(data.provider_name) : null, 100);
  let mediaType = preview.media_type;
  if (data.type === 'video') mediaType = 'video';
  else if (mediaType === 'website' && provider && provider.toLowerCase() === 'spotify') mediaType = 'music';
  return {
    ...preview,
    title: fallbackTitle && title ? title : preview.title,
    image: preview.image || absolutize(data.thumbnail_url ? String(data.thumbnail_url) : '', preview.url),
    image_width: preview.image ? preview.image_width : null,
    image_height: preview.image ? preview.image_height : null,
    site_name: preview.site_name && preview.site_name !== hostnameOf(preview.url) ? preview.site_name : (provider || preview.site_name),
    author: preview.author || cleanText(data.author_name ? String(data.author_name) : null, 120),
    media_type: mediaType,
  };
}

async function enrichWithOEmbed(oembedUrl, preview) {
  try {
    const target = await assertPublicHttpUrl(oembedUrl);
    const { bytes, contentType } = await fetchCapped(target, {
      timeoutMs: OEMBED_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
      acceptHeader: 'application/json',
    });
    const data = JSON.parse(decodeHtmlBytes(bytes, contentType));
    return mergeOEmbedPreview(preview, data);
  } catch {
    return preview;
  }
}

// A pasted direct media URL (no HTML page behind it) still gets a card:
// the file itself is the preview image/video.
export function directMediaPreview(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const ext = (parsed.pathname.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  const kind = IMAGE_EXTS.has(ext) ? 'image' : VIDEO_EXTS.has(ext) ? 'video' : AUDIO_EXTS.has(ext) ? 'audio' : null;
  if (!kind) return null;
  const segment = parsed.pathname.split('/').filter(Boolean).pop() || '';
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch { /* keep raw segment */ }
  const title = cleanText(decoded.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '), 300);
  const siteHost = hostnameOf(parsed.toString());
  let icon = null;
  try {
    icon = new URL('/favicon.ico', parsed).toString();
  } catch { /* keep null */ }
  return {
    url: parsed.toString(),
    title: title || siteHost,
    description: null,
    image: kind === 'image' ? parsed.toString() : null,
    image_width: null,
    image_height: null,
    icon,
    site_name: siteHost,
    author: null,
    media_type: kind === 'image' ? 'image' : kind,
    video: kind === 'video' ? parsed.toString() : null,
  };
}

export async function getLinkPreview(rawUrl) {
  // v2: previews now carry icon/author/media_type/image dimensions.
  const key = `veyra:v2:linkprev:${String(rawUrl).slice(0, 500)}`;
  const memory = memoryGet(key);
  if (memory && typeof memory === 'object') return memory;
  const cached = await redisGetJson(key);
  if (cached && typeof cached === 'object') {
    memorySet(key, cached, CACHE_TTL_SECONDS);
    return cached;
  }
  const store = async (value, ttlSeconds) => {
    memorySet(key, value, ttlSeconds);
    await redisSetJson(key, value, ttlSeconds);
  };

  const startUrl = await assertPublicHttpUrl(String(rawUrl));
  const direct = directMediaPreview(startUrl.toString());
  if (direct) {
    await store(direct, CACHE_TTL_SECONDS);
    return direct;
  }

  const { bytes, finalUrl, contentType } = await fetchCapped(startUrl);
  if (!contentType.includes('html') && !contentType.includes('text')) {
    throw new Error('Not an HTML page.');
  }
  const html = decodeHtmlBytes(bytes, contentType);
  let preview = parseLinkPreviewHtml(html, finalUrl);

  const oembedUrl = findOEmbedUrl(html, finalUrl) || knownOEmbedUrl(finalUrl);
  if (oembedUrl && (!preview.author || !preview.image)) {
    preview = await enrichWithOEmbed(oembedUrl, preview);
  }

  if (!preview.title && !preview.description && !preview.image) {
    // Cache negative results briefly so dead/JS-only pages don't refetch per render.
    await store(preview, NEGATIVE_TTL_SECONDS);
    return preview;
  }
  await store(preview, CACHE_TTL_SECONDS);
  return preview;
}
