import { useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";
import { signChatUrl } from "@/lib/media/mediaUrl";
import { cn } from "@/lib/utils";

interface ChatImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  sourceUrl?: string;
  placeholderClassName?: string;
}

const MAX_RETRIES = 10;
const RETRY_BASE_MS = 400;
const RETRY_MAX_MS = 15_000;

export function ChatImage({ src, sourceUrl, loading = "lazy", decoding = "async", className, alt, onLoad, placeholderClassName, ...rest }: ChatImageProps) {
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
    const delay = Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), RETRY_MAX_MS);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      try {
        const fresh = await signChatUrl(resignUrl);
        const busted = fresh + (fresh.includes("?") ? "&" : "?") + "r=" + Date.now();
        setCurrentSrc(busted);
      } catch { void 0; }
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
          data-save-media="image"
          src={currentSrc}
          onError={handleError}
          onLoad={(event) => {
            setLoaded(true);
            onLoad?.(event);
          }}
          loading={loading}
          decoding={decoding}
          alt={alt}
          className={cn(
            "bg-muted/30 transition-opacity duration-300",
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
