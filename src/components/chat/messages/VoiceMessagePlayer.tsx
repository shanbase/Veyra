import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Play, Pause } from "lucide-react";
import { cn } from "@/lib/utils";

interface VoiceMessagePlayerProps {
  url: string;
  duration?: number;
  isOwn: boolean;
}

const BAR_COUNT = 48;

// Deterministic pseudo-waveform seeded by the media URL — gives every voice
// message a stable, organic-looking waveform (like Discord's) without needing
// real peak data. Same URL always renders the same bars.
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
    // Bias toward mid heights so it looks like speech, not noise.
    bars.push(0.25 + (h / 4294967296) * 0.75);
  }
  return bars;
}

export function VoiceMessagePlayer({ url, duration: storedDuration, isOwn }: VoiceMessagePlayerProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);

  const bars = useMemo(() => waveformFor(url), [url]);

  // MediaRecorder webm/opus files often carry no (or wrong) duration metadata,
  // so audio.duration can report e.g. 3x the real length. The recording
  // duration stored in the message payload is wall-clock accurate — prefer it
  // and only fall back to the container duration for legacy messages.
  const duration = storedDuration && storedDuration > 0 ? storedDuration : mediaDuration;

  useEffect(() => {
    const audio = new Audio(url);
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

    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);

    return () => {
      audio.pause();
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.src = "";
    };
  }, [url]);

  const togglePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => setIsPlaying(false));
    } else {
      audio.pause();
    }
  }, []);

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
  const activeBars = Math.floor(progress * BAR_COUNT);

  const colors = isOwn
    ? {
        button: "bg-primary-foreground/15 text-primary-foreground hover:bg-primary-foreground/25",
        barPlayed: "bg-primary-foreground",
        barIdle: "bg-primary-foreground/35",
        time: "text-primary-foreground/70",
      }
    : {
        button: "bg-primary/10 text-primary hover:bg-primary/20",
        barPlayed: "bg-primary",
        barIdle: "bg-primary/30",
        time: "text-muted-foreground",
      };

  return (
    <div className="flex w-full min-w-0 items-center gap-2 sm:min-w-[200px]">
      <button
        type="button"
        aria-label={isPlaying ? "Pause voice message" : "Play voice message"}
        className={cn(
          "flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full transition-colors",
          colors.button,
        )}
        onClick={togglePlayback}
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
          className="flex h-6 w-full cursor-pointer items-center gap-[2px]"
          onClick={(e) => seekTo(e.clientX)}
        >
          {bars.map((v, i) => (
            <span
              key={i}
              className={cn(
                "flex-1 rounded-full transition-colors duration-75",
                i < activeBars ? colors.barPlayed : colors.barIdle,
              )}
              style={{ height: `${Math.max(3, Math.round(v * 22))}px` }}
            />
          ))}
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
