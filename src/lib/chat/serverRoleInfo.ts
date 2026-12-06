import type { ServerDetail, ServerRole } from "./servers";

// Per-user role presentation for a server channel: the color Discord would
// paint the username with (highest role carrying a color), the highest
// assigned role's name (for the little chip next to the name), the server
// nickname, and whether the user owns the server.
export interface ServerMemberRoleInfo {
  color: string | null;
  roleName: string | null;
  nickname: string | null;
  isOwner: boolean;
}

export function buildServerMemberRoleInfo(
  detail: ServerDetail | null | undefined,
): Record<string, ServerMemberRoleInfo> {
  if (!detail) return {};
  const rolesById = new Map(detail.roles.map((r: ServerRole) => [r.id, r]));
  const info: Record<string, ServerMemberRoleInfo> = {};
  for (const member of detail.members) {
    const assigned = (member.role_ids || [])
      .map((id) => rolesById.get(id))
      .filter((r): r is ServerRole => !!r && !r.is_everyone)
      .sort((a, b) => b.position - a.position);
    const colorRole = assigned.find((r) => r.color) || null;
    info[member.user_id] = {
      color: colorRole?.color ?? null,
      roleName: assigned[0]?.name ?? null,
      nickname: member.nickname || null,
      isOwner: detail.server.owner_id === member.user_id,
    };
  }
  return info;
}
