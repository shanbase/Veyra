import { describe, expect, it } from "vitest";
import { mediaFilenameFromUrl } from "./downloadMedia";

describe("mediaFilenameFromUrl", () => {
  it("keeps a real file name from a signed storage URL", () => {
    const url =
      "https://bucket.example/chat-images/global/1700000000000-abc123.png?token=xyz&expires=3600";
    expect(mediaFilenameFromUrl(url)).toBe("1700000000000-abc123.png");
  });

  it("decodes and sanitizes path segments", () => {
    expect(mediaFilenameFromUrl("https://cdn.example/a%20b%3Fc.jpg")).toBe("a b_c.jpg");
  });

  it("infers the extension from the content type when the URL has none", () => {
    expect(mediaFilenameFromUrl("https://cdn.example/media/abc", "image/gif")).toBe("abc.gif");
    expect(mediaFilenameFromUrl("https://cdn.example/media/abc", "video/webm; codecs=vp9", "video")).toBe(
      "abc.webm",
    );
  });

  it("falls back to a kind-based extension for unknown types", () => {
    expect(mediaFilenameFromUrl("https://cdn.example/media/abc", null, "video")).toBe("abc.mp4");
    expect(mediaFilenameFromUrl("https://cdn.example/media/abc", "application/octet-stream", "image")).toBe(
      "abc.png",
    );
  });

  it("generates a name when the URL ends at a directory", () => {
    expect(mediaFilenameFromUrl("https://cdn.example/media/", "image/jpeg")).toBe("media.jpg");
    expect(mediaFilenameFromUrl("not a url", "image/png")).toBe("media.png");
  });

  it("names blob previews with a timestamp and inferred extension", () => {
    expect(mediaFilenameFromUrl("blob:https://veyra.example/550e8400-e29b-41d4-a716-446655440000", "image/webp")).toMatch(
      /^media-\d+\.webp$/,
    );
  });
});
