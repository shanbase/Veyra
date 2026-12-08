import { describe, expect, it } from "vitest";
import { mergeAuthUserProfile, type VeyraUser } from "./authApi";

const baseUser: VeyraUser = {
  id: "u1",
  email: "shan@example.com",
  username: "oldname",
  display_name: "Old Name",
  avatar_url: "https://cdn.example.com/avatars/u1/avatar?t=1",
  user_metadata: { username: "oldname", display_name: "Old Name" },
};

describe("mergeAuthUserProfile", () => {
  it("merges identity fields and keeps user_metadata in sync", () => {
    const merged = mergeAuthUserProfile(baseUser, {
      username: "newname",
      display_name: "New Name",
      avatar_url: "https://cdn.example.com/avatars/u1/avatar?t=2",
    }) as VeyraUser;
    expect(merged.id).toBe("u1");
    expect(merged.email).toBe("shan@example.com");
    expect(merged.username).toBe("newname");
    expect(merged.display_name).toBe("New Name");
    expect(merged.avatar_url).toBe("https://cdn.example.com/avatars/u1/avatar?t=2");
    expect(merged.user_metadata).toEqual({ username: "newname", display_name: "New Name" });
  });

  it("leaves fields absent from the patch unchanged", () => {
    const merged = mergeAuthUserProfile(baseUser, { display_name: "Only Name" }) as VeyraUser;
    expect(merged.username).toBe("oldname");
    expect(merged.display_name).toBe("Only Name");
    expect(merged.avatar_url).toBe(baseUser.avatar_url);
    expect(merged.user_metadata.username).toBe("oldname");
  });

  it("allows clearing the avatar with null", () => {
    const merged = mergeAuthUserProfile(baseUser, { avatar_url: null }) as VeyraUser;
    expect(merged.avatar_url).toBeNull();
  });

  it("returns nullish users unchanged", () => {
    expect(mergeAuthUserProfile(null, { username: "x" })).toBeNull();
    expect(mergeAuthUserProfile(undefined, { username: "x" })).toBeUndefined();
  });
});
