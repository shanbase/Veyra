import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { signChatUrl } from "@/lib/media/mediaUrl";
import { cn } from "@/lib/utils";

interface ChatVideoProps {
  src: string;
  className?: string;
  onClick?: () => void;
}

const MAX_RETRIES = 6;
const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 10_000;

/**
 * Chat video thumbnail: muted inline preview that opens a lightbox on click.
 * Self-heals like ChatImage — on error it re-signs the storage URL and retries
 * with backoff. Stays invisible until the first frame is ready so users see a
 * shimmer instead of a black box or broken player, which is especially
 * noticeable on mobile connections.
 */
export function ChatVideo({ src, className, onClick }: ChatVideoProps) {
  const [currentSrc, setCurrentSrc] = useState(src);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const retriesRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCurrentSrc(src);
    setLoaded(false);
    setFailed(false);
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
        const fresh = await signChatUrl(src);
        setCurrentSrc(fresh + (fresh.includes("?") ? "&" : "?") + "r=" + Date.now());
      } catch {
        /* further errors may retry until MAX_RETRIES */
      }
    }, delay);
  };

  if (failed) {
    return (
      <div className="flex h-40 w-full max-w-md items-center justify-center rounded-lg border border-dashed border-border bg-muted/40 text-xs text-muted-foreground">
        Video unavailable
      </div>
    );
  }

  return (
    <div
      // The whole thumbnail (including the play overlay, which sits above
      // the <video>) is the right-click target for the menu's Save item;
      // data-media-url carries the resolved src since currentSrc is
      // unreliable pre-metadata.
      data-save-media="video"
      data-media-url={currentSrc}
      className="relative h-40 w-full max-w-md cursor-pointer overflow-hidden rounded-lg bg-muted/40"
      onClick={onClick}
    >
      {!loaded && (
        <span className="absolute inset-0 animate-pulse bg-muted/40" aria-hidden="true" />
      )}
      <video
        src={currentSrc}
        className={cn(
          "h-full w-full object-contain",
          loaded ? "opacity-100" : "invisible opacity-0",
        )}
        muted
        playsInline
        preload="metadata"
        onLoadedData={() => setLoaded(true)}
        onError={handleError}
      />
      {loaded && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 transition-colors hover:bg-black/20">
          <div className="rounded-full bg-white/90 p-3">
            <Play className="h-6 w-6 fill-black text-black" />
          </div>
        </div>
      )}
    </div>
  );
}
