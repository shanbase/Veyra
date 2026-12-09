import { describe, expect, it } from "vitest";
import { messageMentionsMe, parseMentions } from "./mentions";

const ROLE_ID = "11111111-2222-3333-4444-555555555555";
const CHANNEL_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("parseMentions", () => {
  it("parses everyone, here, usernames, role tokens, and channel tokens", () => {
    const parsed = parseMentions(`hi @everyone @here @shan <@&${ROLE_ID}> <#${CHANNEL_ID}>`);
    expect(parsed.everyone).toBe(true);
    expect(parsed.here).toBe(true);
    expect(parsed.usernames).toEqual(["shan"]);
    expect(parsed.roleIds).toEqual([ROLE_ID]);
    expect(parsed.channelIds).toEqual([CHANNEL_ID]);
  });

  it("dedupes role and channel tokens", () => {
    const parsed = parseMentions(`<@&${ROLE_ID}> <@&${ROLE_ID}> <#${CHANNEL_ID}> <#${CHANNEL_ID}>`);
    expect(parsed.roleIds).toEqual([ROLE_ID]);
    expect(parsed.channelIds).toEqual([CHANNEL_ID]);
  });
});

describe("messageMentionsMe", () => {
  it("matches @here for online viewers", () => {
    expect(messageMentionsMe("hey @here folks", "shan")).toBe(true);
  });

  it("matches role tokens held by the viewer", () => {
    expect(messageMentionsMe(`ping <@&${ROLE_ID}>`, "shan", [ROLE_ID])).toBe(true);
    expect(messageMentionsMe(`ping <@&${ROLE_ID}>`, "shan", ["other-role"])).toBe(false);
    expect(messageMentionsMe(`ping <@&${ROLE_ID}>`, "shan")).toBe(false);
  });
});
