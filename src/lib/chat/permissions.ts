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
  VIEW_AUDIT_LOG: 1n << 7n,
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
  const b = permBits(bits);
  // Administrator bypasses every permission check, matching the server.
  return (b & PERMISSIONS.ADMINISTRATOR) === PERMISSIONS.ADMINISTRATOR || (b & perm) === perm;
}

export function hasAnyPerm(bits: bigint | string | number | null | undefined, perms: bigint[]): boolean {
  return perms.some((p) => hasPerm(bits, p));
}

export interface PermissionDef {
  bit: bigint;
  label: string;
  hint?: string;
}

export const PERMISSION_GROUPS: { title: string; perms: PermissionDef[] }[] = [
  {
    title: "General",
    perms: [
      { bit: PERMISSIONS.ADMINISTRATOR, label: "Administrator", hint: "Bypasses all permission checks" },
      { bit: PERMISSIONS.MANAGE_GUILD, label: "Manage Server" },
      { bit: PERMISSIONS.MANAGE_CHANNELS, label: "Manage Channels" },
      { bit: PERMISSIONS.MANAGE_ROLES, label: "Manage Roles" },
      { bit: PERMISSIONS.MANAGE_GUILD_EXPRESSIONS, label: "Manage Expressions" },
      { bit: PERMISSIONS.VIEW_AUDIT_LOG, label: "View Audit Log" },
      { bit: PERMISSIONS.CREATE_INSTANT_INVITE, label: "Create Invites" },
      { bit: PERMISSIONS.CHANGE_NICKNAME, label: "Change Nickname" },
      { bit: PERMISSIONS.MANAGE_NICKNAMES, label: "Manage Nicknames" },
    ],
  },
  {
    title: "Membership",
    perms: [
      { bit: PERMISSIONS.KICK_MEMBERS, label: "Kick Members" },
      { bit: PERMISSIONS.BAN_MEMBERS, label: "Ban Members" },
      { bit: PERMISSIONS.MODERATE_MEMBERS, label: "Timeout Members" },
      { bit: PERMISSIONS.MANAGE_MESSAGES, label: "Manage Messages" },
    ],
  },
  {
    title: "Text",
    perms: [
      { bit: PERMISSIONS.VIEW_CHANNEL, label: "View Channel" },
      { bit: PERMISSIONS.SEND_MESSAGES, label: "Send Messages" },
      { bit: PERMISSIONS.READ_MESSAGE_HISTORY, label: "Read Message History" },
      { bit: PERMISSIONS.ADD_REACTIONS, label: "Add Reactions" },
      { bit: PERMISSIONS.EMBED_LINKS, label: "Embed Links" },
      { bit: PERMISSIONS.ATTACH_FILES, label: "Attach Files" },
      { bit: PERMISSIONS.MENTION_EVERYONE, label: "Mention Everyone" },
      { bit: PERMISSIONS.USE_EXTERNAL_EMOJIS, label: "Use External Emojis" },
    ],
  },
  {
    title: "Threads",
    perms: [
      { bit: PERMISSIONS.CREATE_PUBLIC_THREADS, label: "Create Public Threads" },
      { bit: PERMISSIONS.CREATE_PRIVATE_THREADS, label: "Create Private Threads" },
      { bit: PERMISSIONS.SEND_MESSAGES_IN_THREADS, label: "Send Messages in Threads" },
    ],
  },
];
