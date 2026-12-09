import { describe, expect, it } from "vitest";
import { parseCallParticipantMetadata } from "./callMetadata";

describe("parseCallParticipantMetadata", () => {
  it("returns the avatar_url from token metadata", () => {
    expect(parseCallParticipantMetadata(JSON.stringify({ avatar_url: "https://cdn.example/a.png" }))).toEqual({
      avatar_url: "https://cdn.example/a.png",
    });
  });

  it("returns {} for missing or empty metadata", () => {
    expect(parseCallParticipantMetadata(null)).toEqual({});
    expect(parseCallParticipantMetadata(undefined)).toEqual({});
    expect(parseCallParticipantMetadata("")).toEqual({});
  });

  it("returns {} for malformed JSON", () => {
    expect(parseCallParticipantMetadata("{not json")).toEqual({});
    expect(parseCallParticipantMetadata("undefined")).toEqual({});
  });

  it("ignores non-string or empty avatar_url values", () => {
    expect(parseCallParticipantMetadata(JSON.stringify({ avatar_url: "" }))).toEqual({});
    expect(parseCallParticipantMetadata(JSON.stringify({ avatar_url: 42 }))).toEqual({});
    expect(parseCallParticipantMetadata(JSON.stringify({ avatar_url: null }))).toEqual({});
    expect(parseCallParticipantMetadata(JSON.stringify({ other: "x" }))).toEqual({});
  });
});
