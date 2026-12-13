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

function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function ChatVideo({ src, className, onClick }: ChatVideoProps) {
  const [currentSrc, setCurrentSrc] = useState(src);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState<number | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [nearViewport, setNearViewport] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const nudgedRef = useRef(false);
  const retriesRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCurrentSrc(src);
    setLoaded(false);
    setFailed(false);
    setRatio(null);
    setDuration(null);
    setNearViewport(false);
    nudgedRef.current = false;
    retriesRef.current = 0;
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [src]);

  // Only fetch metadata once the tile nears the viewport: a long history
  // full of videos otherwise fires a range request per video up front.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "480px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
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
      } catch { void 0; }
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
      ref={wrapRef}
      data-save-media="video"
      data-media-url={currentSrc}
      className={cn(
        "relative w-full max-w-md cursor-pointer overflow-hidden rounded-lg bg-muted/40",
        !ratio && "h-40",
        className,
      )}
      style={
        ratio
          ? { aspectRatio: `${ratio}`, maxWidth: `min(100%, ${Math.round(320 * ratio)}px)` }
          : undefined
      }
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
        preload={nearViewport ? "metadata" : "none"}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          if (video.videoWidth && video.videoHeight) {
            setRatio(video.videoWidth / video.videoHeight);
          }
          if (Number.isFinite(video.duration)) {
            setDuration(video.duration);
          }
        }}
        onLoadedData={(event) => {
          setLoaded(true);
          // Nudge past the first frame so browsers that don't paint a poster
          // frame for metadata-preloaded videos show the opening image.
          if (!nudgedRef.current) {
            nudgedRef.current = true;
            try {
              event.currentTarget.currentTime = 0.1;
            } catch { void 0; }
          }
        }}
        onError={handleError}
      />
      {loaded && (
        <>
          <div className="absolute inset-0 flex items-center justify-center bg-black/25 transition-colors hover:bg-black/15">
            <div className="rounded-full bg-white/90 p-3">
              <Play className="h-6 w-6 fill-black text-black" />
            </div>
          </div>
          {duration !== null && (
            <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-xs tabular-nums text-white">
              {formatDuration(duration)}
            </span>
          )}
        </>
      )}
    </div>
  );
}
