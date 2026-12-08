import { describe, expect, it } from "vitest";
import { buildServerMemberRoleInfo } from "./serverRoleInfo";
import type { ServerDetail } from "./servers";

function detail(partial: Partial<ServerDetail>): ServerDetail {
  return {
    server: { id: "s1", name: "Test", icon_url: null, banner_url: null, owner_id: "owner" },
    members: [],
    roles: [],
    my_role_ids: [],
    is_owner: false,
    my_permissions: "0",
    ...partial,
  };
}

const roles = [
  { id: "everyone", server_id: "s1", name: "@everyone", color: "#ff0000", permissions: "0", position: 0, hoist: false, mentionable: false, is_everyone: true },
  { id: "mod", server_id: "s1", name: "Mod", color: "#5865f2", permissions: "0", position: 10, hoist: true, mentionable: true, is_everyone: false },
  { id: "vip", server_id: "s1", name: "VIP", color: null, permissions: "0", position: 20, hoist: true, mentionable: false, is_everyone: false },
];

describe("buildServerMemberRoleInfo", () => {
  it("uses the highest role with a color for the name color, highest role for the chip", () => {
    const info = buildServerMemberRoleInfo(detail({
      roles,
      members: [
        { user_id: "u1", nickname: "Ace", joined_at: "", username: "ace", display_name: "Ace D", avatar_url: null, role_ids: ["everyone", "mod", "vip"] },
      ],
    }));
    expect(info.u1).toEqual({ color: "#5865f2", roleName: "VIP", nickname: "Ace", isOwner: false, tagServerId: null });
  });

  it("marks the owner and leaves colorless members plain", () => {
    const info = buildServerMemberRoleInfo(detail({
      roles,
      members: [
        { user_id: "owner", nickname: null, joined_at: "", username: "boss", display_name: null, avatar_url: null, role_ids: ["everyone"] },
        { user_id: "u2", nickname: null, joined_at: "", username: "plain", display_name: null, avatar_url: null },
      ],
    }));
    expect(info.owner).toEqual({ color: null, roleName: null, nickname: null, isOwner: true, tagServerId: null });
    expect(info.u2).toEqual({ color: null, roleName: null, nickname: null, isOwner: false, tagServerId: null });
  });

  it("returns an empty map for missing detail", () => {
    expect(buildServerMemberRoleInfo(null)).toEqual({});
    expect(buildServerMemberRoleInfo(undefined)).toEqual({});
  });
});
