import { useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";
import { signChatUrl } from "@/lib/media/mediaUrl";
import { cn } from "@/lib/utils";

interface ChatImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  /** Canonical storage URL used when re-signing after a load failure.
   * Defaults to `src`. Pass the raw object URL when `src` is already signed. */
  sourceUrl?: string;
  /** Classes for the shimmer box shown before the image loads. Use when the
   * image has no fixed CSS size (single-image messages) so users see a
   * placeholder instead of an empty gap or the alt text. */
  placeholderClassName?: string;
}

// Freshly uploaded objects can take a while to become GET-able on the bucket
// backend (PUT returns before the object is fully propagated). Keep retrying
// with exponential backoff for ~95s total so a just-sent image self-heals
// instead of settling on "unavailable" until the next page load.
const MAX_RETRIES = 10;
const RETRY_BASE_MS = 400;
const RETRY_MAX_MS = 15_000;

/**
 * Image that self-heals when its (signed) storage URL has expired, failed to
 * load, or isn't yet propagated — e.g. when rendered from cached messages with
 * stale signed URLs, or right after a realtime insert where the freshly
 * uploaded object isn't queryable yet. On error it re-signs the URL and retries
 * with backoff so the user never has to refresh the page. Caching is preserved.
 *
 * The <img> stays invisible until it actually loads — otherwise browsers show
 * the alt text ("Shared image 1") for the whole loading/retry window, which is
 * especially visible on slow mobile connections. A shimmer placeholder covers
 * the area instead; once retries are exhausted it settles on an "unavailable"
 * tile.
 */
export function ChatImage({ src, sourceUrl, loading = "lazy", className, alt, onLoad, placeholderClassName, ...rest }: ChatImageProps) {
  const [currentSrc, setCurrentSrc] = useState(src);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const retriesRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resignUrl = sourceUrl || src;

  useEffect(() => {
    setCurrentSrc(src);
    setFailed(false);
    setLoaded(false);
    retriesRef.current = 0;
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [src]);

  const handleError = () => {
    if (retriesRef.current >= MAX_RETRIES) {
      setFailed(true);
      return;
    }
    const attempt = retriesRef.current + 1;
    retriesRef.current = attempt;
    setLoaded(false);
    // Exponential backoff gives storage time to propagate a just-uploaded
    // object before we re-sign and retry.
    const delay = Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), RETRY_MAX_MS);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      try {
        const fresh = await signChatUrl(resignUrl);
        // Cache-bust so the browser refetches instead of reusing a failed entry.
        const busted = fresh + (fresh.includes("?") ? "&" : "?") + "r=" + Date.now();
        setCurrentSrc(busted);
      } catch {
        /* leave as-is; further errors may retry until MAX_RETRIES */
      }
    }, delay);
  };

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt || "Image unavailable"}
        className={cn(
          "flex flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-muted/40 text-muted-foreground",
          className,
        )}
      >
        <ImageOff className="h-5 w-5 opacity-60" />
        <span className="text-[10px]">Image unavailable</span>
      </div>
    );
  }

  return (
    <>
      {!loaded && placeholderClassName && (
        <span
          aria-hidden="true"
          className={cn("block animate-pulse rounded-lg bg-muted/40", placeholderClassName)}
        />
      )}
      <span className="relative inline-block max-w-full align-top leading-none">
        <img
          // Marks content media so the message row's right-click handler
          // can resolve the clicked attachment for the menu's Save item —
          // plain <img> renders (avatars, emoji) stay unmarked.
          data-save-media="image"
          src={currentSrc}
          onError={handleError}
          onLoad={(event) => {
            setLoaded(true);
            onLoad?.(event);
          }}
          loading={loading}
          alt={alt}
          className={cn(
            "bg-muted/30 transition-opacity duration-300",
            // Invisible (not just transparent) until loaded so neither the
            // alt text nor a broken-image glyph can flash during retries.
            loaded ? "opacity-100" : "invisible opacity-0",
            className,
          )}
          {...rest}
        />
        {!loaded && (
          <span className="pointer-events-none absolute inset-0 animate-pulse rounded-[inherit] bg-muted/40" />
        )}
      </span>
    </>
  );
}
