import { describe, expect, it } from "vitest";
import {
  SPAM_MAX_MESSAGES,
  SPAM_WINDOW_MS,
  spamRemainingSeconds,
  spamUnlockAt,
} from "./spamBrake";

const T = 1_000_000;

describe("spamUnlockAt", () => {
  it("is null below the limit", () => {
    const stamps = Array.from({ length: SPAM_MAX_MESSAGES - 1 }, (_, i) => T + i * 100);
    expect(spamUnlockAt(stamps, T + 1000)).toBeNull();
    expect(spamUnlockAt([], T)).toBeNull();
  });

  it("ignores sends that already aged out of the window", () => {
    const now = T + SPAM_WINDOW_MS + 500;
    // 8 sends, but all older than the window relative to `now`.
    const stamps = Array.from({ length: SPAM_MAX_MESSAGES }, (_, i) => T + i * 100);
    expect(spamUnlockAt(stamps, now)).toBeNull();
  });

  it("unlocks when the oldest send leaves the window at exactly the max", () => {
    const stamps = Array.from({ length: SPAM_MAX_MESSAGES }, (_, i) => T + i * 1000);
    const now = T + 7500;
    expect(spamUnlockAt(stamps, now)).toBe(T + SPAM_WINDOW_MS);
  });

  it("waits for the excess sends to expire when over the limit", () => {
    // 10 sends 1s apart starting at T. At T+9500 all 10 are in-window;
    // sending unlocks once 3 have expired — the 3rd oldest (index 2)
    // leaves the window at T+2000+10000... relative indexing below.
    const stamps = Array.from({ length: 10 }, (_, i) => T + i * 1000);
    const now = T + 9500;
    // length 10, max 8 -> index 10-8=2 -> stamps[2] + window
    expect(spamUnlockAt(stamps, now)).toBe(stamps[2] + SPAM_WINDOW_MS);
  });

  it("drops to null as soon as the unlock time is reached", () => {
    const stamps = Array.from({ length: SPAM_MAX_MESSAGES }, (_, i) => T + i * 1000);
    const unlock = T + SPAM_WINDOW_MS;
    expect(spamUnlockAt(stamps, unlock)).toBeNull();
    expect(spamUnlockAt(stamps, unlock - 1)).toBe(unlock);
  });
});

describe("spamRemainingSeconds", () => {
  it("rounds up partial seconds and floors at zero", () => {
    expect(spamRemainingSeconds(T + 7000, T)).toBe(7);
    expect(spamRemainingSeconds(T + 6500, T)).toBe(7);
    expect(spamRemainingSeconds(T + 6100, T)).toBe(7);
    expect(spamRemainingSeconds(T + 6000, T)).toBe(6);
    expect(spamRemainingSeconds(T, T)).toBe(0);
    expect(spamRemainingSeconds(T - 5000, T)).toBe(0);
  });
});
