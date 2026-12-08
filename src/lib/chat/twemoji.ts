const TWEMOJI_BASE = "https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/";

const EMOJI_RE_BASE = [
  "\\u{1F600}-\\u{1F64F}",
  "\\u{1F300}-\\u{1F5FF}",
  "\\u{1F680}-\\u{1F6FF}",
  "\\u{1F700}-\\u{1F77F}",
  "\\u{1F780}-\\u{1F7FF}",
  "\\u{1F800}-\\u{1F8FF}",
  "\\u{1F900}-\\u{1F9FF}",
  "\\u{1FA70}-\\u{1FAFF}",
  "\\u{2600}-\\u{26FF}",
  "\\u{2B50}",
  "\\u{2700}-\\u{27BF}",
  "\\u{2300}-\\u{23FF}",
  "\\u{203C}\\u{2049}\\u{2122}\\u{2139}",
  "\\u{2194}-\\u{21AA}",
  "\\u{2934}-\\u{2935}",
  "\\u{3030}\\u{303D}\\u{3297}\\u{3299}",
].join("");

const REGIONAL_RE = "[\\u{1F1E6}-\\u{1F1FF}]";

export const EMOJI_GRAPHEME_RE = new RegExp(
  "(?:" +
    `${REGIONAL_RE}{2}` +
    "|[0-9#*]\\uFE0F?\\u20E3" +
    `|(?:[${EMOJI_RE_BASE}]\\uFE0F?(?:[\\u{1F3FB}-\\u{1F3FF}])?(?:\\u200D[${EMOJI_RE_BASE}]\\uFE0F?(?:[\\u{1F3FB}-\\u{1F3FF}])?)+)` +
    `|(?:[${EMOJI_RE_BASE}]\\uFE0F?(?:[\\u{1F3FB}-\\u{1F3FF}])?)` +
    ")",
  "gu",
);

export function twemojiUrl(grapheme: string): string {
  // Twemoji strips VS16 everywhere EXCEPT between U+2764 and a following ZWJ
  // (e.g. 1f468-200d-2764-fe0f-200d-1f468, 2764-fe0f-200d-1f525) — dropping it
  // there 404s on the CDN.
  const cps = [...grapheme].map((ch) => ch.codePointAt(0)!);
  const file = cps
    .filter((cp, i) => cp !== 0xfe0f || (cps[i - 1] === 0x2764 && cps[i + 1] === 0x200d))
    .map((cp) => cp.toString(16));
  return `${TWEMOJI_BASE}${file.join("-")}.png`;
}

export function splitEmojiGraphemes(text: string): Array<{ emoji: string } | { text: string }> {
  const out: Array<{ emoji: string } | { text: string }> = [];
  let last = 0;
  const re = new RegExp(EMOJI_GRAPHEME_RE.source, "gu");
  for (const m of text.matchAll(re)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push({ text: text.slice(last, idx) });
    out.push({ emoji: m[0] });
    last = idx + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export function isSingleEmoji(value: string): boolean {
  const t = value.trim();
  if (!t) return false;
  const parts = splitEmojiGraphemes(t);
  return parts.length === 1 && "emoji" in parts[0];
}
