import { describe, expect, it } from "vitest";
import { buildAudioBody, parseAudioBody } from "./voiceMessage";

describe("voice message payload codec", () => {
  it("round-trips url + duration (legacy format)", () => {
    const body = buildAudioBody("https://cdn.example.com/v.m4a", 12);
    expect(body).toBe("https://cdn.example.com/v.m4a:12");
    expect(parseAudioBody(body)).toEqual({
      url: "https://cdn.example.com/v.m4a",
      duration: 12,
      peaks: undefined,
    });
  });

  it("round-trips url + peaks + duration", () => {
    const peaks = Array.from({ length: 48 }, (_, i) => (i % 10) + 1);
    const body = buildAudioBody("https://cdn.example.com/v.webm", 5, peaks);
    const parsed = parseAudioBody(body);
    expect(parsed.url).toBe("https://cdn.example.com/v.webm");
    expect(parsed.duration).toBe(5);
    expect(parsed.peaks).toEqual(peaks);
  });

  it("parses legacy payloads without peaks", () => {
    const parsed = parseAudioBody("https://cdn.example.com/v.m4a:7");
    expect(parsed).toEqual({
      url: "https://cdn.example.com/v.m4a",
      duration: 7,
      peaks: undefined,
    });
  });

  it("parses payloads with no duration", () => {
    const parsed = parseAudioBody("https://cdn.example.com/v.m4a");
    expect(parsed.url).toBe("https://cdn.example.com/v.m4a");
    expect(parsed.duration).toBeUndefined();
  });

  it("handles blob urls", () => {
    const body = buildAudioBody("blob:https://app.example.com/abc-123", 3, [1, 2, 3, 4, 5, 6, 7, 8]);
    const parsed = parseAudioBody(body);
    expect(parsed.url).toBe("blob:https://app.example.com/abc-123");
    expect(parsed.duration).toBe(3);
    expect(parsed.peaks).toHaveLength(8);
  });

  it("does not treat short numeric url tails as peaks", () => {
    // A URL ending in :<digits> without a full peaks segment must not lose
    // its tail — peaks require >=8 comma-separated values.
    const parsed = parseAudioBody("https://cdn.example.com/file:123:9");
    expect(parsed.url).toBe("https://cdn.example.com/file:123");
    expect(parsed.duration).toBe(9);
    expect(parsed.peaks).toBeUndefined();
  });

  it("drops peaks when duration is missing", () => {
    const body = buildAudioBody("https://cdn.example.com/v.m4a", undefined, [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(body).toBe("https://cdn.example.com/v.m4a");
  });
});
