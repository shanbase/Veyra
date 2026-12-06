// Discord-compatible permission bits — mirrors server/api/rpc/permissions.mjs.
// BigInt throughout: Discord's bitfield exceeds 32 bits (MODERATE_MEMBERS is
// bit 40) and JS bitwise operators silently truncate to 32 bits.
export const PERMISSIONS = {
  CREATE_INSTANT_INVITE: 1n << 0n,
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  ADD_REACTIONS: 1n << 6n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  ATTACH_FILES: 1n << 15n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MENTION_EVERYONE: 1n << 17n,
  USE_EXTERNAL_EMOJIS: 1n << 18n,
  CHANGE_NICKNAME: 1n << 26n,
  MANAGE_NICKNAMES: 1n << 27n,
  MANAGE_ROLES: 1n << 28n,
  MANAGE_WEBHOOKS: 1n << 29n,
  MANAGE_GUILD_EXPRESSIONS: 1n << 30n,
  CREATE_PUBLIC_THREADS: 1n << 35n,
  CREATE_PRIVATE_THREADS: 1n << 36n,
  SEND_MESSAGES_IN_THREADS: 1n << 38n,
  MODERATE_MEMBERS: 1n << 40n,
} as const;

// Permission strings arrive from the API as decimal integers (BIGINT columns).
export function permBits(value: string | number | bigint | null | undefined): bigint {
  if (value == null) return 0n;
  try {
    return BigInt(value);
  } catch {
    return 0n;
  }
}

export function hasPerm(bits: bigint | string | number | null | undefined, perm: bigint): boolean {
  return (permBits(bits) & perm) === perm;
}

export function hasAnyPerm(bits: bigint | string | number | null | undefined, perms: bigint[]): boolean {
  const b = permBits(bits);
  return perms.some((p) => (b & p) === p);
}
