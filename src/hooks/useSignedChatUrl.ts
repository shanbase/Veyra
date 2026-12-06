import { useEffect, useState } from "react";
import { isSafeMediaUrl, signChatUrl } from "@/lib/media/mediaUrl";

/**
 * Resolves a chat-storage object URL to a short-lived signed GET URL.
 * Non-storage URLs (blob:/data:/public CDN) pass through unchanged.
 * Returns null while signing so callers never paint a raw private URL
 * (which 403s and flashes alt text / Avatar fallback).
 */
export function useSignedChatUrl(url: string | null | undefined): string | null {
  const [signed, setSigned] = useState<string | null>(null);

  useEffect(() => {
    if (!url || !isSafeMediaUrl(url)) {
      setSigned(null);
      return;
    }

    // Local object/data URLs don't need a round trip — paint immediately.
    if (url.startsWith("blob:") || url.startsWith("data:")) {
      setSigned(url);
      return;
    }

    let cancelled = false;
    setSigned(null);

    void signChatUrl(url)
      .then((result) => {
        if (!cancelled) setSigned(result || null);
      })
      .catch(() => {
        if (!cancelled) setSigned(null);
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  return signed;
}
