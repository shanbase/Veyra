// GET /api/calls/token embeds { avatar_url } in the LiveKit JWT metadata
// so camera-off call tiles can show the profile photo without extra
// fetches. Kept dependency-free so it is unit-testable without importing
// the LiveKit/Capacitor stack.
export function parseCallParticipantMetadata(metadata: string | null | undefined): { avatar_url?: string } {
  if (!metadata) return {};
  try {
    const parsed = JSON.parse(metadata) as { avatar_url?: unknown };
    return typeof parsed?.avatar_url === "string" && parsed.avatar_url ? { avatar_url: parsed.avatar_url } : {};
  } catch {
    return {};
  }
}
