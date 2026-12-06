import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/nativeSession", () => ({
  apiFetch: vi.fn(async () => new Response("{}", { status: 200 })),
}));

import { extractLinks } from "./linkPreviews";

describe("extractLinks", () => {
  it("extracts links, dedupes, and caps at max", () => {
    const links = extractLinks(
      "see https://example.com/a and https://example.com/a again, plus https://example.org/b and https://example.net/c",
    );
    expect(links).toEqual(["https://example.com/a", "https://example.org/b"]);
  });

  it("ignores links inside code spans and blocks", () => {
    const links = extractLinks("run `https://example.com/code` then https://example.com/real ```\nhttps://example.com/block\n```");
    expect(links).toEqual(["https://example.com/real"]);
  });

  it("trims trailing prose punctuation but keeps balanced parens in the URL", () => {
    expect(extractLinks("(see https://example.com/a).")).toEqual(["https://example.com/a"]);
    expect(extractLinks("wiki: https://en.wikipedia.org/wiki/Foo_(bar) done")).toEqual([
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    ]);
    expect(extractLinks("[label](https://example.com/markdown)")).toEqual(["https://example.com/markdown"]);
  });

  it("returns nothing for empty or link-free content", () => {
    expect(extractLinks(null)).toEqual([]);
    expect(extractLinks(undefined)).toEqual([]);
    expect(extractLinks("")).toEqual([]);
    expect(extractLinks("no links here, just www.example.com")).toEqual([]);
  });
});
