import { describe, expect, it } from "vitest";
import { resolveNotificationTarget, targetFromPushData } from "./target";

describe("resolveNotificationTarget", () => {
  it("routes friend requests to the friends page", () => {
    expect(resolveNotificationTarget({ type: "friend_request" })).toBe("/friends");
  });

  it("needs a DM lookup for accepted friends", () => {
    expect(resolveNotificationTarget({ type: "friend_accepted", actor_id: "u1" })).toBeNull();
  });

  it("routes message requests to their conversation", () => {
    expect(resolveNotificationTarget({ type: "message_request", conversation_id: "c1" })).toBe("/chat?c=c1");
    expect(resolveNotificationTarget({ type: "message_request_accepted", conversation_id: "c2" })).toBe("/chat?c=c2");
  });

  it("routes server mentions to the channel", () => {
    expect(resolveNotificationTarget({ type: "mention", server_id: "s1", channel_id: "ch1" })).toBe("/s/s1?ch=ch1");
  });

  it("routes announcements and DMs", () => {
    expect(resolveNotificationTarget({ type: "announcement" })).toBe("/announcements");
    expect(resolveNotificationTarget({ type: "message", conversation_id: "c9" })).toBe("/chat?c=c9");
    expect(resolveNotificationTarget({ type: "message" })).toBe("/global-chat");
  });
});

describe("targetFromPushData", () => {
  it("maps push payloads to the same destinations", () => {
    expect(targetFromPushData({ type: "friend_request" })).toBe("/friends");
    expect(targetFromPushData({ type: "message_request", conversation_id: "c1" })).toBe("/chat?c=c1");
    expect(targetFromPushData({ type: "mention", server_id: "s1", channel_id: "ch1" })).toBe("/s/s1?ch=ch1");
    expect(targetFromPushData({ channel: "global" })).toBe("/global-chat");
    expect(targetFromPushData({})).toBe("/chat");
  });
});
