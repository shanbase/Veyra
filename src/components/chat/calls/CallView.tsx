import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  Loader2,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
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
        "flex h-full w-full items-center justify-center bg-gradient-to-br from-brand/20 via-card/50 to-card/80 font-bold text-brand",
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
  fill = false,
}: {
  participant: CallTileParticipant;
  speaking: boolean;
  compact?: boolean;
  fill?: boolean;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden bg-card/80 border border-white/10 transition-all duration-200",
        fill ? "h-full w-full min-h-0 rounded-xl" : "aspect-video w-full rounded-2xl",
        speaking ? "ring-[3px] ring-emerald-400 shadow-[0_0_0_4px_hsl(var(--brand)/0.25)]" : "ring-1 ring-white/10",
      )}
    >
      {participant.cameraTrack ? (
        <AttachedTrack track={participant.cameraTrack} kind="video" mirror={participant.isLocal} className="object-contain" />
      ) : (
        <ParticipantAvatar
          name={participant.name}
          avatarUrl={participant.avatarUrl}
          initialClassName={compact ? "text-2xl" : "text-5xl"}
        />
      )}
      {participant.audioTrack && <AttachedTrack track={participant.audioTrack} kind="audio" />}
      <div className="absolute bottom-2 left-2 flex max-w-[85%] items-center gap-1.5 rounded-full bg-black/50 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">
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
      <div className="absolute bottom-2 left-2 rounded-full bg-black/50 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">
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

// Messenger-style call surface: the remote video fills the screen, your own
// video is a small PiP in the top-right, controls are floating circles
// centered at the bottom, and audio-only/waiting states center a large
// circular avatar with the name underneath.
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
  const showPip = !!local && hasRemote && !screenSharer;
  const singleRemote = !screenSharer && remotes.length === 1 ? remotes[0] : null;

  // Messenger behavior: in a 1:1 video call the chrome (header/controls)
  // auto-hides after a few seconds; any pointer activity brings it back.
  const [chromeVisible, setChromeVisible] = useState(true);
  const chromeTimerRef = useRef<number | null>(null);
  const pokeChrome = useCallback(() => {
    setChromeVisible(true);
    if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    chromeTimerRef.current = window.setTimeout(() => setChromeVisible(false), 3500);
  }, []);
  const singleVideoActive = !!singleRemote?.cameraTrack && status === "connected";
  useEffect(() => {
    if (singleVideoActive) {
      pokeChrome();
    } else {
      setChromeVisible(true);
      if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    }
    return () => {
      if (chromeTimerRef.current) window.clearTimeout(chromeTimerRef.current);
    };
  }, [singleVideoActive, pokeChrome]);

  // Draggable self-view PiP (Messenger-style): free positioning clamped to
  // the stage, below the header and above the control bar.
  const pipRef = useRef<HTMLDivElement | null>(null);
  const [pipPos, setPipPos] = useState<{ x: number; y: number } | null>(null);
  const pipDragRef = useRef<{ dx: number; dy: number } | null>(null);

  const circleBtn =
    "flex h-14 w-14 items-center justify-center rounded-full shadow-lg backdrop-blur-md transition-all active:scale-95";
  const btnOn = "bg-white/20 text-white hover:bg-white/30";
  const btnOff = "bg-white text-zinc-900 hover:bg-zinc-200";

  const statusLine = (
    <>
      {status === "connecting" && (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Connecting…
        </>
      )}
      {status === "connected" && !hasRemote && (waitingLabel || `Calling ${title}…`)}
      {status === "connected" && hasRemote && (
        <>
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
          {formatDuration(elapsed)}
        </>
      )}
      {status === "error" && "Call failed"}
    </>
  );

  return (
    <div
      className="fixed inset-0 z-[70] overflow-hidden bg-black text-white"
      onPointerDown={pokeChrome}
      onPointerMove={pokeChrome}
    >
      {/* Stage fills the whole screen; header/controls float above it. */}
      <div className="absolute inset-0">
        {status === "error" ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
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
          <div className="flex h-full flex-col gap-2 px-3 pb-28 pt-[4.5rem] sm:px-5">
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
        ) : singleRemote ? (
          singleRemote.cameraTrack ? (
            <div className="relative h-full w-full bg-black">
              {/* Blurred fill behind a zoomed-out contained frame: the
                  scale simulates holding the phone at arm's length
                  (Messenger framing — head and chest, not a cropped
                  face) for any source aspect, since Android cameras
                  deliver landscape frames regardless of requests. */}
              <AttachedTrack
                track={singleRemote.cameraTrack}
                kind="video"
                className="absolute inset-0 h-full w-full object-cover opacity-40 blur-2xl scale-110"
              />
              <AttachedTrack
                track={singleRemote.cameraTrack}
                kind="video"
                className="absolute inset-0 h-full w-full object-contain scale-[0.68]"
              />
              {singleRemote.audioTrack && (
                <AttachedTrack track={singleRemote.audioTrack} kind="audio" />
              )}
              {speakingIds.has(singleRemote.identity) && (
                <div className="pointer-events-none absolute inset-0 ring-4 ring-inset ring-emerald-400/60" />
              )}
              <div
                className={cn(
                  "absolute bottom-24 left-3 z-10 flex max-w-[70%] items-center gap-1.5 rounded-full bg-black/50 px-3 py-1.5 text-sm font-medium text-white backdrop-blur-sm transition-opacity duration-300",
                  chromeVisible ? "opacity-100" : "opacity-0",
                )}
              >
                <span className="truncate">{singleRemote.name}</span>
                {singleRemote.micEnabled ? (
                  <Mic className="h-3.5 w-3.5 flex-shrink-0 text-emerald-300" />
                ) : (
                  <MicOff className="h-3.5 w-3.5 flex-shrink-0 text-red-400" />
                )}
              </div>
            </div>
          ) : (
            <div className="relative flex h-full w-full items-center justify-center">
              {singleRemote.avatarUrl && (
                <img
                  src={singleRemote.avatarUrl}
                  alt=""
                  className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-3xl"
                />
              )}
              {singleRemote.audioTrack && (
                <AttachedTrack track={singleRemote.audioTrack} kind="audio" />
              )}
              <div className="relative flex flex-col items-center px-6 text-center">
                <div className="h-32 w-32 overflow-hidden rounded-full shadow-2xl ring-4 ring-white/15 sm:h-36 sm:w-36">
                  <ParticipantAvatar
                    name={singleRemote.name}
                    avatarUrl={singleRemote.avatarUrl}
                    initialClassName="text-5xl"
                  />
                </div>
                <p className="mt-5 max-w-xs truncate text-2xl font-semibold">{singleRemote.name}</p>
                <p className="mt-1 flex items-center gap-1.5 text-sm text-white/65">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  {formatDuration(elapsed)}
                </p>
              </div>
            </div>
          )
        ) : hasRemote ? (
          <div
            className={cn(
              "grid h-full w-full gap-1 p-1 pb-28 pt-[4.5rem]",
              remotes.length === 2 && "grid-cols-1 grid-rows-2 sm:grid-cols-2 sm:grid-rows-1",
              remotes.length > 2 && remotes.length <= 4 && "grid-cols-2",
              remotes.length > 4 && "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4",
            )}
          >
            {remotes.map((p) => (
              <ParticipantTile key={p.identity} participant={p} speaking={speakingIds.has(p.identity)} fill />
            ))}
          </div>
        ) : (
          <div className="relative flex h-full w-full items-center justify-center">
            {titleAvatarUrl && (
              <img
                src={titleAvatarUrl}
                alt=""
                className="pointer-events-none absolute inset-0 h-full w-full scale-125 object-cover opacity-25 blur-3xl"
              />
            )}
            <div className="relative flex flex-col items-center px-6 text-center">
              <div className="relative h-32 w-32 sm:h-36 sm:w-36">
                <span className="absolute inset-0 animate-ping rounded-full border-2 border-white/20 [animation-duration:2.4s]" />
                <span className="absolute inset-0 animate-ping rounded-full border-2 border-white/10 [animation-delay:0.8s] [animation-duration:2.4s]" />
                <div className="relative h-full w-full overflow-hidden rounded-full shadow-2xl ring-4 ring-white/15">
                  <ParticipantAvatar name={title} avatarUrl={titleAvatarUrl} initialClassName="text-5xl" />
                </div>
              </div>
              <p className="mt-5 max-w-xs truncate text-2xl font-semibold">{title}</p>
              <p className="mt-1 text-sm text-white/65">
                {status === "connecting" ? "Connecting…" : waitingLabel || `Calling ${title}…`}
              </p>
            </div>
          </div>
        )}

        {/* Self-view PiP, top-right under the header (Messenger placement). */}
        {showPip && local && (
          <div
            ref={pipRef}
            onPointerDown={(e) => {
              const el = pipRef.current;
              if (!el) return;
              const r = el.getBoundingClientRect();
              pipDragRef.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
              el.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const drag = pipDragRef.current;
              const el = pipRef.current;
              if (!drag || !el) return;
              const r = el.getBoundingClientRect();
              const maxX = Math.max(8, window.innerWidth - r.width - 8);
              const maxY = Math.max(56, window.innerHeight - r.height - 96);
              setPipPos({
                x: Math.min(Math.max(8, e.clientX - drag.dx), maxX),
                y: Math.min(Math.max(56, e.clientY - drag.dy), maxY),
              });
            }}
            onPointerUp={() => {
              pipDragRef.current = null;
            }}
            onPointerCancel={() => {
              pipDragRef.current = null;
            }}
            style={pipPos ? { left: pipPos.x, top: pipPos.y } : undefined}
            className={cn(
              "absolute z-10 aspect-[4/5] w-32 cursor-grab touch-none select-none overflow-hidden rounded-2xl shadow-2xl ring-1 ring-white/25 active:cursor-grabbing sm:aspect-video sm:w-44",
              pipPos ? "" : "right-3 top-[4.25rem] sm:right-4",
            )}
          >
            {local.cameraTrack ? (
              <AttachedTrack track={local.cameraTrack} kind="video" mirror />
            ) : (
              <ParticipantAvatar name={local.name} avatarUrl={local.avatarUrl} initialClassName="text-2xl" />
            )}
            <div className="absolute bottom-1.5 left-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 backdrop-blur-sm">
              {local.micEnabled ? (
                <Mic className="h-3 w-3 text-emerald-300" />
              ) : (
                <MicOff className="h-3 w-3 text-red-400" />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Floating header: minimize left, name + status center, count right. */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start gap-2 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] transition-opacity duration-300 sm:px-4",
          chromeVisible ? "opacity-100" : "opacity-0",
        )}
      >
        <button
          type="button"
          onClick={onMinimize}
          aria-label="Minimize call"
          className={cn(
            "pointer-events-auto flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-md transition-colors hover:bg-black/55",
            !chromeVisible && "pointer-events-none",
          )}
        >
          <ChevronDown className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1 pt-0.5 text-center">
          <p className="truncate text-[15px] font-semibold drop-shadow">{title}</p>
          <p className="flex items-center justify-center gap-1.5 text-xs text-white/75 drop-shadow">
            {statusLine}
          </p>
        </div>
        <div className="flex w-10 flex-shrink-0 justify-end">
          {hasRemote && participants.length > 2 && (
            <div className="flex items-center gap-1 rounded-full bg-black/35 px-2.5 py-1.5 text-xs font-medium backdrop-blur-md">
              <Users className="h-3.5 w-3.5" />
              {participants.length}
            </div>
          )}
        </div>
      </div>

      {reconnecting && status !== "error" && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full bg-amber-500/90 px-3.5 py-1.5 text-xs font-medium text-amber-950 shadow-lg">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reconnecting…
        </div>
      )}

      {/* Floating circular controls, centered at the bottom. */}
      {status !== "error" && (
        <div
          className={cn(
            "absolute inset-x-0 bottom-0 z-20 flex flex-col items-center gap-2.5 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] transition-opacity duration-300",
            chromeVisible ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        >
          {publishNotice && (
            <p className="max-w-md rounded-full bg-amber-500/15 px-3.5 py-1.5 text-center text-xs font-medium text-amber-300 backdrop-blur-sm">
              {publishNotice}
            </p>
          )}
          <div className="flex items-center gap-3 sm:gap-4">
            <button
              type="button"
              onClick={toggleMic}
              aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
              title={micOn ? "Mute" : "Unmute"}
              className={cn(circleBtn, micOn ? btnOn : btnOff)}
            >
              {micOn ? <Mic className="h-6 w-6" /> : <MicOff className="h-6 w-6" />}
            </button>
            <button
              type="button"
              onClick={toggleCam}
              aria-label={camOn ? "Turn camera off" : "Turn camera on"}
              title={camOn ? "Turn off camera" : "Turn on camera"}
              className={cn(circleBtn, camOn ? btnOn : btnOff)}
            >
              {camOn ? <Video className="h-6 w-6" /> : <VideoOff className="h-6 w-6" />}
            </button>
            {camOn && hasCameraChoice && switchCamera && (
              <button
                type="button"
                onClick={switchCamera}
                aria-label="Switch camera"
                title="Switch camera"
                className={cn(circleBtn, btnOn)}
              >
                <RefreshCw className="h-6 w-6" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleScreen}
              aria-label={sharing ? "Stop screen share" : "Share screen"}
              title={sharing ? "Stop sharing" : "Share screen"}
              className={cn(circleBtn, sharing ? btnOff : btnOn)}
            >
              <MonitorUp className="h-6 w-6" />
            </button>
            <Button
              type="button"
              onClick={onEnd}
              aria-label="End call"
              title="End call"
              size="icon"
              variant="destructive"
              className="h-16 w-16 shadow-xl"
            >
              <Phone className="h-7 w-7 rotate-[135deg]" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
