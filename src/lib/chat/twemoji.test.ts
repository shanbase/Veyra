import { describe, it, expect } from "vitest";
import { splitEmojiGraphemes, twemojiUrl, isSingleEmoji } from "./twemoji";

const count = (t: string) => splitEmojiGraphemes(t).filter((p) => "emoji" in p).length;
const file = (g: string) => twemojiUrl(g).split("/").pop();

describe("twemoji grapheme splitting", () => {
  it("counts single emoji amid text", () => {
    expect(count("hello 👋 world")).toBe(1);
  });
  it("counts adjacent emoji separately", () => {
    expect(count("😀😀")).toBe(2);
  });
  it("keeps ZWJ sequences as one grapheme", () => {
    expect(count("👨‍👩‍👧‍👦 family")).toBe(1);
  });
  it("keeps skin tones attached", () => {
    expect(count("👍🏽 ok")).toBe(1);
  });
  it("pairs regional indicators into flags", () => {
    expect(count("🇺🇸 flag")).toBe(1);
  });
  it("handles VS16 hearts and symbols", () => {
    expect(count("❤️ heart")).toBe(1);
    expect(count("☀️ sun")).toBe(1);
    expect(count("⚡ zap")).toBe(1);
    expect(count("⭐ star")).toBe(1);
  });
  it("handles keycaps", () => {
    expect(count("1️⃣ one")).toBe(1);
    expect(count("#️⃣ hash")).toBe(1);
  });
  it("ignores plain text", () => {
    expect(count("no emoji here")).toBe(0);
    expect(count("call me at 5, code #42")).toBe(0);
  });
});

describe("twemojiUrl", () => {
  it("maps graphemes to Twemoji filenames", () => {
    expect(file("👋")).toBe("1f44b.png");
    expect(file("❤️")).toBe("2764.png"); // VS16 stripped
    expect(file("👍🏽")).toBe("1f44d-1f3fd.png");
    expect(file("🇺🇸")).toBe("1f1fa-1f1f8.png");
    expect(file("👨‍👩‍👧‍👦")).toBe("1f468-200d-1f469-200d-1f467-200d-1f466.png");
  });
});

describe("isSingleEmoji", () => {
  it("accepts exactly one grapheme", () => {
    expect(isSingleEmoji("👋")).toBe(true);
    expect(isSingleEmoji("👍🏽")).toBe(true);
    expect(isSingleEmoji(" ❤️ ")).toBe(true);
  });
  it("rejects multi-grapheme and text", () => {
    expect(isSingleEmoji("👋👋")).toBe(false);
    expect(isSingleEmoji("hi")).toBe(false);
    expect(isSingleEmoji("")).toBe(false);
  });
});
