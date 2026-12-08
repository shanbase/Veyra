import type { ServerDetail, ServerRole } from "./servers";

export interface ServerMemberRoleInfo {
  color: string | null;
  roleName: string | null;
  nickname: string | null;
  isOwner: boolean;
  tagServerId: string | null;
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
      tagServerId: member.tag_server_id ?? null,
    };
  }
  return info;
}
