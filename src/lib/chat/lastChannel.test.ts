import { describe, expect, it } from "vitest";
import {
  clearLastChannelId,
  getLastChannelId,
  lastChannelKey,
  pickServerLandingChannel,
  setLastChannelId,
  visibleServerChannels,
} from "./lastChannel";
import { PERMISSIONS } from "./permissions";
import type { ServerChannel } from "./servers";

const ALL = PERMISSIONS.VIEW_CHANNEL.toString();
const NONE = "0";

const channel = (id: string, name: string, position: number, permissions: string = ALL): ServerChannel => ({
  id,
  name,
  topic: null,
  category_id: null,
  position,
  kind: "channel",
  server_id: "server-1",
  last_message_at: "",
  unread_count: 0,
  permissions,
});

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe("last channel storage", () => {
  it("round-trips per user + server and isolates accounts/servers", () => {
    const storage = memoryStorage();
    setLastChannelId("user-a", "server-1", "ch-2", storage);
    expect(getLastChannelId("user-a", "server-1", storage)).toBe("ch-2");
    expect(getLastChannelId("user-b", "server-1", storage)).toBeNull();
    expect(getLastChannelId("user-a", "server-2", storage)).toBeNull();
    expect(lastChannelKey("user-a", "server-1")).toBe("veyra:last-channel:user-a:server-1");
  });

  it("clears and tolerates missing ids", () => {
    const storage = memoryStorage();
    setLastChannelId("user-a", "server-1", "ch-2", storage);
    clearLastChannelId("user-a", "server-1", storage);
    expect(getLastChannelId("user-a", "server-1", storage)).toBeNull();
    expect(getLastChannelId(null, "server-1", storage)).toBeNull();
    expect(getLastChannelId("user-a", null, storage)).toBeNull();
  });
});

describe("pickServerLandingChannel", () => {
  const channels = [
    channel("ch-random", "random", 0),
    channel("ch-general", "general", 5),
    channel("ch-ann", "announcements", 1),
  ];

  it("prefers the remembered channel when it is still visible", () => {
    expect(pickServerLandingChannel(channels, "ch-ann")?.id).toBe("ch-ann");
  });

  it("falls back to #general when there is no remembered channel", () => {
    expect(pickServerLandingChannel(channels, null)?.id).toBe("ch-general");
  });

  it("skips a remembered channel that was deleted or is no longer visible", () => {
    expect(pickServerLandingChannel(channels, "ch-deleted")?.id).toBe("ch-general");
    const hidden = [...channels, channel("ch-secret", "secret", 0, NONE)];
    expect(pickServerLandingChannel(hidden, "ch-secret")?.id).toBe("ch-general");
  });

  it("falls back to the lowest-position visible channel without a #general", () => {
    const noGeneral = [channel("b", "beta", 3), channel("a", "alpha", 1)];
    expect(pickServerLandingChannel(noGeneral, null)?.id).toBe("a");
  });

  it("returns null when no channel is visible", () => {
    expect(pickServerLandingChannel([], "ch-1")).toBeNull();
    expect(pickServerLandingChannel([channel("x", "hidden", 0, NONE)], null)).toBeNull();
  });
});

describe("visibleServerChannels", () => {
  it("filters out channels without VIEW_CHANNEL", () => {
    const list = [channel("a", "a", 0), channel("b", "b", 1, NONE)];
    expect(visibleServerChannels(list).map((c) => c.id)).toEqual(["a"]);
  });
});
