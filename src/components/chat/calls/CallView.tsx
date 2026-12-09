import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Loader2,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  RotateCcw,
  Users,
  Video,
  VideoOff,
} from "lucide-react";
import type { Track } from "livekit-client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CallStatus, CallTileParticipant } from "./useCallRoom";

export function AttachedTrack({
  track,
  kind,
  mirror = false,
  className,
}: {
  track?: Track;
  kind: "video" | "audio";
  mirror?: boolean;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = kind === "video" ? videoRef.current : audioRef.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track, kind]);

  if (!track) return null;
  if (kind === "audio") {
    return <audio ref={audioRef} autoPlay className="hidden" />;
  }
  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      className={cn("h-full w-full object-cover", mirror && "-scale-x-100", className)}
    />
  );
}

function AvatarFallback({ name, className }: { name: string; className?: string }) {
  const initial = (name?.[0] || "?").toUpperCase();
  return (
    <div
      className={cn(
        "flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/40 via-zinc-800 to-zinc-900 font-bold text-white",
        className,
      )}
    >
      {initial}
    </div>
  );
}

// Camera-off face of a tile: the profile photo when we have one (token
// metadata), the initial underneath otherwise — and again if the photo
// fails to load, so a tile is never blank.
export function ParticipantAvatar({
  name,
  avatarUrl,
  initialClassName,
}: {
  name: string;
  avatarUrl?: string | null;
  initialClassName?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [avatarUrl]);
  return (
    <div className="relative h-full w-full overflow-hidden">
      <AvatarFallback name={name} className={initialClassName} />
      {avatarUrl && !imgFailed && (
        <img
          src={avatarUrl}
          alt=""
          onError={() => setImgFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </div>
  );
}

function ParticipantTile({
  participant,
  speaking,
  compact = false,
}: {
  participant: CallTileParticipant;
  speaking: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "relative aspect-video w-full overflow-hidden rounded-2xl bg-zinc-900 transition-all duration-150",
        speaking ? "ring-[3px] ring-emerald-400" : "ring-1 ring-white/10",
      )}
    >
      {participant.cameraTrack ? (
        <AttachedTrack track={participant.cameraTrack} kind="video" mirror={participant.isLocal} />
      ) : (
        <ParticipantAvatar
          name={participant.name}
          avatarUrl={participant.avatarUrl}
          initialClassName={compact ? "text-2xl" : "text-5xl"}
        />
      )}
      {participant.audioTrack && <AttachedTrack track={participant.audioTrack} kind="audio" />}
      <div className="absolute bottom-2 left-2 flex max-w-[85%] items-center gap-1.5 rounded-md bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">
        <span className="truncate">
          {participant.isLocal ? `${participant.name} (you)` : participant.name}
        </span>
        {participant.micEnabled ? (
          <Mic className="h-3.5 w-3.5 flex-shrink-0 text-emerald-300" />
        ) : (
          <MicOff className="h-3.5 w-3.5 flex-shrink-0 text-red-400" />
        )}
      </div>
    </div>
  );
}

function ScreenTile({ participant }: { participant: CallTileParticipant }) {
  if (!participant.screenTrack) return null;
  return (
    <div className="relative h-full w-full overflow-hidden rounded-2xl bg-black ring-1 ring-white/10">
      <AttachedTrack track={participant.screenTrack} kind="video" className="object-contain" />
      <div className="absolute bottom-2 left-2 rounded-md bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">
        {participant.isLocal ? "Your screen" : `${participant.name}'s screen`}
      </div>
    </div>
  );
}

export function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface CallViewProps {
  status: CallStatus;
  error: string | null;
  reconnecting: boolean;
  publishNotice: string | null;
  participants: CallTileParticipant[];
  speakingIds: Set<string>;
  micOn: boolean;
  camOn: boolean;
  sharing: boolean;
  hasRemote: boolean;
  hasCameraChoice?: boolean;
  toggleMic: () => void;
  toggleCam: () => void;
  switchCamera?: () => void;
  toggleScreen: () => void;
  title: string;
  /** Photo for the waiting hero (DM peer / caller); initials otherwise. */
  titleAvatarUrl?: string | null;
  waitingLabel?: string;
  onEnd: () => void;
  onMinimize: () => void;
  onRetry?: () => void;
}

export function CallView({
  status,
  error,
  reconnecting,
  publishNotice,
  participants,
  speakingIds,
  micOn,
  camOn,
  sharing,
  hasRemote,
  hasCameraChoice = false,
  toggleMic,
  toggleCam,
  switchCamera,
  toggleScreen,
  title,
  titleAvatarUrl,
  waitingLabel,
  onEnd,
  onMinimize,
  onRetry,
}: CallViewProps) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!hasRemote) return;
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [hasRemote]);

  const local = participants.find((p) => p.isLocal);
  const remotes = participants.filter((p) => !p.isLocal);
  const screenSharer = participants.find((p) => p.screenTrack);
  const gridParticipants = screenSharer ? participants : hasRemote ? remotes : participants;
  const showPip = !!local && (hasRemote || !!screenSharer);

  const controlBtn =
    "flex h-12 w-12 items-center justify-center rounded-full transition-all active:scale-95";

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-zinc-950 text-white">
      {/* Header */}
      <div className="flex items-center gap-3 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-4">
        <button
          type="button"
          onClick={onMinimize}
          aria-label="Minimize call"
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          <p className="flex items-center gap-1.5 text-xs text-white/60">
            {status === "connecting" && (
              <>
                <Loader2 className="h-3 w-3 animate-spin" /> Connecting…
              </>
            )}
            {status === "connected" && !hasRemote && (waitingLabel || `Calling ${title}…`)}
            {status === "connected" && hasRemote && (
              <>
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
                {formatDuration(elapsed)}
              </>
            )}
            {status === "error" && "Call failed"}
          </p>
        </div>
        {hasRemote && (
          <div className="flex flex-shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium">
            <Users className="h-3.5 w-3.5" />
            {participants.length}
          </div>
        )}
      </div>

      {reconnecting && status !== "error" && (
        <div className="pointer-events-none absolute left-1/2 top-16 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-amber-500/90 px-3.5 py-1.5 text-xs font-medium text-amber-950 shadow-lg">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reconnecting…
        </div>
      )}

      {/* Stage */}
      <div className="relative min-h-0 flex-1 px-3 pb-2 pt-2 sm:px-6">
        {status === "error" ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-red-500/15">
              <PhoneOff className="h-9 w-9 text-red-400" />
            </div>
            <p className="max-w-sm text-sm text-white/70">
              {error || "Something went wrong starting this call."}
            </p>
            <div className="flex gap-2">
              {onRetry && (
                <Button onClick={onRetry} variant="secondary" className="rounded-full">
                  <RotateCcw className="mr-2 h-4 w-4" /> Try again
                </Button>
              )}
              <Button onClick={onEnd} variant="destructive" className="rounded-full">
                <PhoneOff className="mr-2 h-4 w-4" /> End call
              </Button>
            </div>
          </div>
        ) : screenSharer ? (
          <div className="flex h-full flex-col gap-2">
            <div className="min-h-0 flex-1">
              <ScreenTile participant={screenSharer} />
            </div>
            <div className="flex flex-shrink-0 gap-2 overflow-x-auto pb-1">
              {participants.map((p) => (
                <div key={p.identity} className="w-36 flex-shrink-0 sm:w-44">
                  <ParticipantTile participant={p} speaking={speakingIds.has(p.identity)} compact />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center">
            {!hasRemote ? (
              <div className="flex flex-col items-center text-center">
                <div className="relative h-32 w-32 sm:h-36 sm:w-36">
                  <span className="absolute inset-0 animate-ping rounded-full border-2 border-white/25 [animation-duration:1.8s]" />
                  <span className="absolute inset-0 animate-ping rounded-full border-2 border-white/15 [animation-delay:0.6s] [animation-duration:1.8s]" />
                  <div className="relative h-full w-full overflow-hidden rounded-full ring-4 ring-white/10">
                    <ParticipantAvatar name={title} avatarUrl={titleAvatarUrl} initialClassName="text-5xl" />
                  </div>
                </div>
                <p className="mt-5 max-w-xs truncate text-xl font-semibold">{title}</p>
                <p className="mt-1 text-sm text-white/60">
                  {status === "connecting" ? "Connecting…" : waitingLabel || `Calling ${title}…`}
                </p>
              </div>
            ) : (
              <div
                className={cn(
                  "grid w-full gap-3",
                  gridParticipants.length <= 1 && "max-w-2xl grid-cols-1",
                  gridParticipants.length === 2 && "max-w-4xl grid-cols-1 sm:grid-cols-2",
                  gridParticipants.length > 2 &&
                    gridParticipants.length <= 4 &&
                    "max-w-4xl grid-cols-2",
                  gridParticipants.length > 4 &&
                    "max-w-5xl grid-cols-2 sm:grid-cols-3 lg:grid-cols-4",
                )}
              >
                {gridParticipants.map((p) => (
                  <ParticipantTile key={p.identity} participant={p} speaking={speakingIds.has(p.identity)} />
                ))}
                {status === "connecting" && participants.length === 0 && (
                  <div className="flex aspect-video w-full items-center justify-center rounded-2xl bg-zinc-900 ring-1 ring-white/10">
                    <Loader2 className="h-8 w-8 animate-spin text-white/40" />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Self-view PiP */}
        {showPip && local && (
          <div className="absolute bottom-3 right-3 z-10 aspect-video w-32 overflow-hidden rounded-xl shadow-2xl ring-1 ring-white/25 sm:bottom-4 sm:right-4 sm:w-44">
            {local.cameraTrack ? (
              <AttachedTrack track={local.cameraTrack} kind="video" mirror />
            ) : (
              <ParticipantAvatar name={local.name} avatarUrl={local.avatarUrl} initialClassName="text-2xl" />
            )}
            <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium text-white">
              {local.micEnabled ? (
                <Mic className="h-3 w-3 text-emerald-300" />
              ) : (
                <MicOff className="h-3 w-3 text-red-400" />
              )}
              You
            </div>
          </div>
        )}
      </div>

      {/* Controls */}
      {status !== "error" && (
        <div className="flex flex-col items-center gap-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-1">
          {publishNotice && (
            <p className="max-w-md rounded-full bg-amber-500/15 px-3.5 py-1.5 text-center text-xs font-medium text-amber-300">
              {publishNotice}
            </p>
          )}
          <div className="flex items-center gap-2 rounded-full bg-white/10 p-2 shadow-xl backdrop-blur-md">
            <button
              type="button"
              onClick={toggleMic}
              aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
              title={micOn ? "Mute" : "Unmute"}
              className={cn(
                controlBtn,
                micOn
                  ? "bg-white/15 text-white hover:bg-white/25"
                  : "bg-red-500 text-white hover:bg-red-600",
              )}
            >
              {micOn ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={toggleCam}
              aria-label={camOn ? "Turn camera off" : "Turn camera on"}
              title={camOn ? "Turn off camera" : "Turn on camera"}
              className={cn(
                controlBtn,
                camOn
                  ? "bg-white/15 text-white hover:bg-white/25"
                  : "bg-zinc-700 text-white/70 hover:bg-zinc-600",
              )}
            >
              {camOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
            </button>
            {camOn && hasCameraChoice && switchCamera && (
              <button
                type="button"
                onClick={switchCamera}
                aria-label="Switch camera"
                title="Switch camera"
                className={cn(controlBtn, "bg-white/15 text-white hover:bg-white/25")}
              >
                <RefreshCw className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleScreen}
              aria-label={sharing ? "Stop screen share" : "Share screen"}
              title={sharing ? "Stop sharing" : "Share screen"}
              className={cn(
                controlBtn,
                sharing
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-white/15 text-white hover:bg-white/25",
              )}
            >
              <MonitorUp className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={onMinimize}
              aria-label="Minimize call"
              title="Minimize"
              className={cn(controlBtn, "bg-white/15 text-white hover:bg-white/25")}
            >
              <PictureInPicture2 className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={onEnd}
              aria-label="End call"
              title="End call"
              className="flex h-12 items-center gap-2 rounded-full bg-red-500 px-5 text-sm font-semibold text-white transition-all hover:bg-red-600 active:scale-95"
            >
              <PhoneOff className="h-5 w-5" />
              <span className="hidden sm:inline">Leave</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
