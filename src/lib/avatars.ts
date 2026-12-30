/**
 * Base profile avatars for Veyra signup.
 *
 * Users cannot choose their avatar — one of these 5 designs is assigned
 * deterministically from the user ID via a hash, so the same user ID always
 * gets the same design. Files live in public/avatars/base/ and are served at
 * /avatars/base/<name>.svg.
 */
export const BASE_AVATARS = [
  { id: "flower", url: "/avatars/base/flower.svg" },
  { id: "planet", url: "/avatars/base/planet.svg" },
  { id: "lightning", url: "/avatars/base/lightning.svg" },
  { id: "message", url: "/avatars/base/message.svg" },
  { id: "crystal", url: "/avatars/base/crystal.svg" },
] as const;

export type BaseAvatarId = (typeof BASE_AVATARS)[number]["id"];
export const BASE_AVATAR_COUNT = BASE_AVATARS.length;

/**
 * djb2-style hash (32-bit) so the assignment is stable across clients and
 * the server (the same algorithm is mirrored in server/api/auth/routes.mjs).
 */
function hashUserId(userId: string): number {
  let hash = 5381;
  for (let i = 0; i < userId.length; i++) {
    hash = ((hash << 5) + hash) + userId.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

/**
 * Assign one of the 5 base avatars to a user ID. Deterministic: the same
 * userId always yields the same avatar. Users can't override it.
 */
export function assignBaseAvatar(userId: string): { id: BaseAvatarId; url: string } {
  const index = Math.abs(hashUserId(userId)) % BASE_AVATAR_COUNT;
  return BASE_AVATARS[index];
}

export function assignBaseAvatarUrl(userId: string): string {
  return assignBaseAvatar(userId).url;
}
