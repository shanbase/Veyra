const FRIEND_CODE_PATTERN = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/i;

export function extractFriendCode(raw: string): string | null {
  const value = String(raw || "").trim();
  if (!value) return null;
  const base = typeof window !== "undefined" ? window.location.origin : "http://localhost";
  try {
    const url = new URL(value, base);
    const code = url.searchParams.get("code") || url.searchParams.get("friend");
    if (code) return code.trim().toUpperCase();
    const match = value.match(/[?&](?:code|friend)=([A-Za-z0-9]+)/);
    if (match) return match[1].toUpperCase();
  } catch { void 0; }
  const bare = value.replace(/[\s-]/g, "").toUpperCase();
  return FRIEND_CODE_PATTERN.test(bare) ? bare : null;
}
