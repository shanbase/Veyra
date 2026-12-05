import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Play, Pause } from "lucide-react";
import { signChatUrl } from "@/lib/media/mediaUrl";
import { cn } from "@/lib/utils";

interface VoiceMessagePlayerProps {
  url: string;
  duration?: number;
  /** Real waveform peaks (1-10) captured during recording. Falls back to a
   * seeded approximation for messages sent before waveforms existed. */
  peaks?: number[];
  isOwn: boolean;
}

const BAR_COUNT = 48;

// Deterministic pseudo-waveform seeded by the media URL — stable fallback for
// voice messages recorded before real peaks were stored.
function waveformFor(seed: string): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < BAR_COUNT; i++) {
    h ^= h << 13; h >>>= 0;
    h ^= h >> 17;
    h ^= h << 5; h >>>= 0;
    bars.push(0.25 + (h / 4294967296) * 0.75);
  }
  return bars;
}

// Signed media URLs expire — re-sign and retry a few times so an old cached
// message doesn't leave a dead play button.
const MAX_RETRIES = 5;
const RETRY_BASE_MS = 600;
const RETRY_MAX_MS = 8_000;

export function VoiceMessagePlayer({ url, duration: storedDuration, peaks, isOwn }: VoiceMessagePlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [mediaSrc, setMediaSrc] = useState(url);
  const [failed, setFailed] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const retriesRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bars = useMemo(() => {
    // Real recorded peaks (values 1-10) when available, else the seeded
    // approximation for messages sent before waveforms existed.
    const raw = peaks && peaks.length > 0
      ? peaks.map((p) => p / 10)
      : waveformFor(url);
    // Smooth with a 5-tap weighted moving average — raw max-per-bucket
    // samples and the seeded fallback both look jagged/chunky otherwise.
    const kernel = [1, 2, 3, 2, 1];
    const smoothed = raw.map((_, i) => {
      let sum = 0, weight = 0;
      for (let k = -2; k <= 2; k++) {
        const j = Math.min(raw.length - 1, Math.max(0, i + k));
        sum += raw[j] * kernel[k + 2];
        weight += kernel[k + 2];
      }
      return sum / weight;
    });
    return smoothed.slice(0, BAR_COUNT).map((p) => Math.max(0.15, Math.min(1, p)));
  }, [peaks, url]);

  // MediaRecorder webm/opus files often carry no (or wrong) duration metadata,
  // so audio.duration can report e.g. 3x the real length. The recording
  // duration stored in the message payload is wall-clock accurate — prefer it
  // and only fall back to the container duration for legacy messages.
  const duration = storedDuration && storedDuration > 0 ? storedDuration : mediaDuration;

  const scheduleRetry = useCallback(() => {
    if (retriesRef.current >= MAX_RETRIES) {
      setFailed(true);
      return;
    }
    const attempt = retriesRef.current + 1;
    retriesRef.current = attempt;
    const delay = Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), RETRY_MAX_MS);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      try {
        const fresh = await signChatUrl(url);
        setMediaSrc(fresh + (fresh.includes("?") ? "&" : "?") + "r=" + Date.now());
        setFailed(false);
      } catch {
        scheduleRetry();
      }
    }, delay);
  }, [url]);

  useEffect(() => {
    setMediaSrc(url);
    setFailed(false);
    retriesRef.current = 0;
    setIsPlaying(false);
    setCurrentTime(0);
    setMediaDuration(0);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [url]);

  useEffect(() => {
    if (!mediaSrc || failed) return;
    const audio = new Audio(mediaSrc);
    audio.preload = "metadata";
    audioRef.current = audio;

    const onLoadedMetadata = () => {
      if (audio.duration && isFinite(audio.duration) && audio.duration > 0) {
        setMediaDuration(audio.duration);
      }
    };
    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
      audio.currentTime = 0;
    };
    const onError = () => scheduleRetry();

    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.pause();
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audio.src = "";
    };
  }, [mediaSrc, failed, scheduleRetry]);

  const togglePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || failed) return;
    if (audio.paused) {
      void audio.play().catch(() => scheduleRetry());
    } else {
      audio.pause();
    }
  }, [failed, scheduleRetry]);

  const seekTo = useCallback((clientX: number) => {
    const audio = audioRef.current;
    const el = waveformRef.current;
    if (!audio || !el || !(duration > 0)) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrentTime(audio.currentTime);
  }, [duration]);

  const formatTime = (seconds: number): string => {
    const s = Math.max(0, Math.floor(seconds));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  // Theme-adaptive colors: messages are flat (no bubble), so primary-alpha
  // bars wash out on dark backgrounds. Idle bars use foreground at low alpha
  // (always visible), played bars use the accent primary.
  const colors = {
    button: isOwn
      ? "bg-primary/15 text-primary hover:bg-primary/25"
      : "bg-muted text-foreground hover:bg-muted/70",
    barPlayed: "bg-primary",
    barIdle: "bg-foreground/30",
    time: "text-muted-foreground",
  };

  if (failed) {
    return (
      <div className="flex w-full min-w-0 items-center gap-2 sm:min-w-[200px]">
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Play className="ml-0.5 h-4 w-4" />
        </div>
        <span className="text-xs text-muted-foreground">Voice message unavailable</span>
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 items-center gap-2 sm:min-w-[200px]">
      <button
        type="button"
        aria-label={isPlaying ? "Pause voice message" : "Play voice message"}
        className={cn(
          "flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full transition-colors",
          colors.button,
        )}
        onClick={(e) => {
          e.stopPropagation();
          togglePlayback();
        }}
      >
        {isPlaying ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="ml-0.5 h-4 w-4 fill-current" />
        )}
      </button>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div
          ref={waveformRef}
          role="slider"
          aria-label="Voice message progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          className="relative flex h-6 w-full cursor-pointer items-center"
          onClick={(e) => {
            e.stopPropagation();
            seekTo(e.clientX);
          }}
        >
          {/* Idle waveform — full width, dim color */}
          <div className="flex h-full w-full items-center gap-[2px]">
            {bars.map((v, i) => (
              <span
                key={i}
                className={cn("flex-1 rounded-full", colors.barIdle)}
                style={{ height: `${Math.max(3, Math.round(v * 22))}px` }}
              />
            ))}
          </div>
          {/* Played waveform — same bars in accent color, clipped to the exact
              playback position so the fill sweeps smoothly instead of
              snapping bar-by-bar. Inner width is sized to the full container
              (100/progress % of the clipped overlay) so bars stay aligned. */}
          {progress > 0 && (
            <div
              className="pointer-events-none absolute inset-y-0 left-0 overflow-hidden"
              style={{ width: `${progress * 100}%` }}
            >
              <div
                className="flex h-full items-center gap-[2px]"
                style={{ width: `${100 / progress}%` }}
              >
                {bars.map((v, i) => (
                  <span
                    key={i}
                    className={cn("flex-1 rounded-full", colors.barPlayed)}
                    style={{ height: `${Math.max(3, Math.round(v * 22))}px` }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center justify-between">
          <span className={cn("text-[10px] tabular-nums", colors.time)}>
            {formatTime(currentTime)}
          </span>
          <span className={cn("text-[10px] tabular-nums", colors.time)}>
            {formatTime(duration)}
          </span>
        </div>
      </div>
    </div>
  );
}
