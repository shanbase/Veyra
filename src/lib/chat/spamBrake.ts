// Client-side spam brake math (ChatView): sending locks once this many
// messages were sent inside the trailing window. The lock lifts when
// enough of those sends age out of the window for the count to drop
// back below the max.
export const SPAM_WINDOW_MS = 10_000;
export const SPAM_MAX_MESSAGES = 8;

/**
 * Epoch ms at which sending unlocks, or null when the brake is not
 * triggered. Timestamps are send times (chronological); only those
 * inside the trailing window count. Unlock happens when the oldest
 * excess send leaves the window: with N sends in-window, the send at
 * index N - max must expire first.
 */
export function spamUnlockAt(
  timestamps: readonly number[],
  now: number,
  windowMs: number = SPAM_WINDOW_MS,
  maxMessages: number = SPAM_MAX_MESSAGES,
): number | null {
  const inWindow = timestamps.filter((t) => now - t < windowMs);
  if (inWindow.length < maxMessages) return null;
  return inWindow[inWindow.length - maxMessages] + windowMs;
}

/** Whole seconds until unlock, rounded up; 0 once unlocked. */
export function spamRemainingSeconds(retryAt: number, now: number): number {
  return Math.max(0, Math.ceil((retryAt - now) / 1000));
}
