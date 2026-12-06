// Discord renders standard emoji as Twemoji artwork instead of the OS font.
// Veyra mirrors that: every unicode emoji in chat (typed, :shortcode: or
// reaction) is swapped for the Twemoji PNG from the jsDelivr CDN, so all
// clients — Windows, Android, web — show the exact same glyphs.
//
// The emoji-picker-react TWITTER style uses the same Twemoji CDN set, so the
// picker previews and the rendered messages match pixel-for-pixel.

const TWEMOJI_BASE = "https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/";

/** Emoji-presentation codepoints that are valid standalone or with VS16. */
const EMOJI_RE_BASE = [
  "\\u{1F600}-\\u{1F64F}", // emoticons
  "\\u{1F300}-\\u{1F5FF}", // symbols & pictographs (incl. 1F3FB-1F3FF tones)
  "\\u{1F680}-\\u{1F6FF}", // transport & map
  "\\u{1F700}-\\u{1F77F}", // alchemical
  "\\u{1F780}-\\u{1F7FF}", // geometric extended
  "\\u{1F800}-\\u{1F8FF}", // supplemental arrows
  "\\u{1F900}-\\u{1F9FF}", // supplemental symbols
  "\\u{1FA70}-\\u{1FAFF}", // extended-A
  "\\u{2600}-\\u{26FF}", // misc symbols (sun, umbrella, zap…)
  "\\u{2B50}", // star
  "\\u{2700}-\\u{27BF}", // dingbats (check, star, scissors…)
  "\\u{2300}-\\u{23FF}", // misc technical (watch, hourglass…)
  "\\u{203C}\\u{2049}\\u{2122}\\u{2139}", // double exclaim, ?, TM, info
  "\\u{2194}-\\u{21AA}", // arrows
  "\\u{2934}-\\u{2935}", // arrows
  "\\u{3030}\\u{303D}\\u{3297}\\u{3299}", // wavy dash, part alternation, circled ideographs
].join("");

/** Regional indicators pair up into flags — kept separate so two adjacent
 *  non-flag emoji (😀😀) don't merge into one match. */
const REGIONAL_RE = "[\\u{1F1E6}-\\u{1F1FF}]";

/**
 * Matches one grapheme-ish emoji unit, most-specific first: flag pair,
 * keycap, ZWJ sequence, or a single base emoji with optional VS16 and
 * skin tone. The ZWJ branch is greedy so family/profession sequences
 * stay one image.
 */
export const EMOJI_GRAPHEME_RE = new RegExp(
  "(?:" +
    `${REGIONAL_RE}{2}` + // flag pair
    "|[0-9#*]\\uFE0F?\\u20E3" + // keycap
    `|(?:[${EMOJI_RE_BASE}]\\uFE0F?(?:[\\u{1F3FB}-\\u{1F3FF}])?(?:\\u200D[${EMOJI_RE_BASE}]\\uFE0F?(?:[\\u{1F3FB}-\\u{1F3FF}])?)+)` + // ZWJ chain
    `|(?:[${EMOJI_RE_BASE}]\\uFE0F?(?:[\\u{1F3FB}-\\u{1F3FF}])?)` + // single + optional skin tone
    ")",
  "gu",
);

/** Twemoji filename for a grapheme: codepoints joined with '-', VS16 dropped. */
export function twemojiUrl(grapheme: string): string {
  const cps = [...grapheme]
    .map((ch) => ch.codePointAt(0)!)
    .filter((cp) => cp !== 0xfe0f)
    .map((cp) => cp.toString(16));
  return `${TWEMOJI_BASE}${cps.join("-")}.png`;
}

/** Split a plain string into text and emoji-grapheme segments. */
export function splitEmojiGraphemes(text: string): Array<{ emoji: string } | { text: string }> {
  const out: Array<{ emoji: string } | { text: string }> = [];
  let last = 0;
  // Fresh regex per call: a module-level /g regex carries lastIndex between
  // matchAll consumers and silently skips matches.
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

/** True when the value is exactly one emoji grapheme (optionally padded). */
export function isSingleEmoji(value: string): boolean {
  const t = value.trim();
  if (!t) return false;
  const parts = splitEmojiGraphemes(t);
  return parts.length === 1 && "emoji" in parts[0];
}
