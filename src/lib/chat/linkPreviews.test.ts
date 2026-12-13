import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/nativeSession", () => ({
  apiFetch: vi.fn(async () => new Response("{}", { status: 200 })),
}));

import { extractLinks, isGifOnlyMessage, isGifPageUrl } from "./linkPreviews";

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

describe("isGifPageUrl / isGifOnlyMessage", () => {
  const tenorPage = "https://tenor.com/view/cat-cute-kitten-tail-suck-tail-gif-21243409";
  const giphyPage = "https://giphy.com/gifs/some-cat-abc123XYZ";
  const klipyPage = "https://klipy.com/gifs/bubu-dancing-dance";
  const discordUnsigned =
    "https://cdn.discordapp.com/attachments/1487093417556316235/1503649138556932126/ezgif.com-gif-to-apng-converter.gif";
  const discordSigned =
    "https://cdn.discordapp.com/attachments/1487093417556316235/1503649138556932126/ezgif.com-gif-to-apng-converter.gif?ex=660000000000000000&is=650000000000000000&hm=abcdef0123456789";

  it("recognizes Tenor/Giphy pages and direct .gif URLs on any host", () => {
    expect(isGifPageUrl(tenorPage)).toBe(true);
    expect(isGifPageUrl(giphyPage)).toBe(true);
    expect(isGifPageUrl(klipyPage)).toBe(true);
    expect(isGifPageUrl("https://static.klipy.com/ii/abc/cat.gif")).toBe(true);
    expect(isGifPageUrl("https://klipy.com/")).toBe(false);
    expect(isGifPageUrl(discordUnsigned)).toBe(true);
    expect(isGifPageUrl(discordSigned)).toBe(true);
    expect(isGifPageUrl("https://media.tenor.com/abc/cat.gif")).toBe(true);
    expect(isGifPageUrl("https://example.com/article")).toBe(false);
    expect(isGifPageUrl("https://example.com/photo.png")).toBe(false);
    expect(isGifPageUrl("not a url")).toBe(false);
  });

  it("treats a lone GIF link (or lone GIF attachment, no text) as GIF-only", () => {
    expect(isGifOnlyMessage({ content: tenorPage })).toBe(true);
    expect(isGifOnlyMessage({ content: giphyPage })).toBe(true);
    expect(isGifOnlyMessage({ content: klipyPage })).toBe(true);
    expect(isGifOnlyMessage({ content: discordUnsigned })).toBe(true);
    expect(isGifOnlyMessage({ content: discordSigned })).toBe(true);
    expect(isGifOnlyMessage({ content: `  ${tenorPage}  ` })).toBe(true);
    expect(
      isGifOnlyMessage({ content: "", image_url: JSON.stringify([discordSigned]) }),
    ).toBe(true);
    expect(
      isGifOnlyMessage({ content: null, image_url: "https://media.giphy.com/media/x/giphy.gif" }),
    ).toBe(true);
  });

  it("does not treat text-plus-link, plain links, or multi-media as GIF-only", () => {
    expect(isGifOnlyMessage({ content: `look ${tenorPage}` })).toBe(false);
    expect(isGifOnlyMessage({ content: "https://example.com/article" })).toBe(false);
    expect(isGifOnlyMessage({ content: "" })).toBe(false);
    expect(isGifOnlyMessage({ content: null, image_url: null })).toBe(false);
    expect(
      isGifOnlyMessage({
        content: "caption",
        image_url: JSON.stringify(["https://media.giphy.com/media/x/giphy.gif"]),
      }),
    ).toBe(false);
    expect(
      isGifOnlyMessage({
        content: "",
        image_url: JSON.stringify([
          "https://media.giphy.com/media/x/giphy.gif",
          "https://cdn.discordapp.com/attachments/1/2/other.gif",
        ]),
      }),
    ).toBe(false);
    expect(
      isGifOnlyMessage({
        content: "",
        image_url: JSON.stringify(["video:https://cdn.discordapp.com/attachments/1/2/clip.mp4"]),
      }),
    ).toBe(false);
  });
});
