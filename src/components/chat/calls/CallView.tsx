import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, MonitorUp, PhoneOff, Video, VideoOff } from "lucide-react";
import type { Track } from "livekit-client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCallRoom, type CallTileParticipant } from "./useCallRoom";

function AttachedTrack({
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

function ParticipantTile({
  participant,
  speaking,
}: {
  participant: CallTileParticipant;
  speaking: boolean;
}) {
  const initial = (participant.name?.[0] || "?").toUpperCase();
  return (
    <div
      className={cn(
        "relative aspect-video overflow-hidden rounded-xl bg-zinc-900 transition-shadow",
        speaking ? "ring-2 ring-emerald-400" : "ring-1 ring-white/10",
      )}
    >
      {participant.cameraTrack ? (
        <AttachedTrack track={participant.cameraTrack} kind="video" mirror={participant.isLocal} />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/20 text-2xl font-bold text-primary sm:h-20 sm:w-20">
            {initial}
          </div>
        </div>
      )}
      {participant.audioTrack && <AttachedTrack track={participant.audioTrack} kind="audio" />}
      <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
        <span className="max-w-[140px] truncate">
          {participant.isLocal ? `${participant.name} (you)` : participant.name}
        </span>
        {participant.micEnabled ? (
          <Mic className="h-3.5 w-3.5 text-emerald-300" />
        ) : (
          <MicOff className="h-3.5 w-3.5 text-red-400" />
        )}
      </div>
    </div>
  );
}

function ScreenTile({ participant }: { participant: CallTileParticipant }) {
  if (!participant.screenTrack) return null;
  return (
    <div className="relative aspect-video overflow-hidden rounded-xl bg-black ring-1 ring-white/10">
      <AttachedTrack track={participant.screenTrack} kind="video" />
      <div className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-xs font-medium text-white">
        {participant.isLocal ? "Your screen" : `${participant.name}'s screen`}
      </div>
    </div>
  );
}

function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

interface CallViewProps {
  tokenRequest: { conversation_id?: string; channel_id?: string };
  startWithVideo: boolean;
  otherUserName: string;
  onEnd: () => void;
  onRemoteJoined: () => void;
}

export function CallView({ tokenRequest, startWithVideo, otherUserName, onEnd, onRemoteJoined }: CallViewProps) {
  const {
    status,
    error,
    participants,
    speakingIds,
    micOn,
    camOn,
    sharing,
    hasRemote,
    toggleMic,
    toggleCam,
    toggleScreen,
    leave,
  } = useCallRoom({ tokenRequest, startWithVideo, onRemoteJoined });

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!hasRemote) return;
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [hasRemote]);

  const handleEnd = () => {
    leave();
    onEnd();
  };

  const controlBtn =
    "flex h-12 w-12 items-center justify-center rounded-full transition-colors";

  return (
    <div className="absolute inset-0 z-20 flex flex-col bg-background">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="truncate text-sm font-medium">
          {status === "connecting" && "Connecting…"}
          {status === "connected" && !hasRemote && `Calling ${otherUserName}…`}
          {status === "connected" && hasRemote && (
            <>
              <span className="mr-2 inline-block h-2 w-2 rounded-full bg-emerald-400 align-middle" />
              Connected · {formatDuration(elapsed)}
            </>
          )}
          {status === "error" && "Call failed"}
        </p>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-2 sm:px-4">
        {status === "error" ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <p className="max-w-sm text-sm text-muted-foreground">
              {error || "Something went wrong starting this call."}
            </p>
            <Button variant="destructive" onClick={handleEnd}>
              <PhoneOff className="mr-2 h-4 w-4" /> End call
            </Button>
          </div>
        ) : (
          <div className="mx-auto flex h-full max-w-4xl flex-col justify-center gap-3">
            {participants
              .filter((p) => p.screenTrack)
              .map((p) => (
                <ScreenTile key={`screen-${p.identity}`} participant={p} />
              ))}
            <div
              className={cn(
                "grid gap-3",
                participants.length <= 1 ? "mx-auto w-full max-w-xl grid-cols-1" : "grid-cols-1 sm:grid-cols-2",
              )}
            >
              {participants.map((p) => (
                <ParticipantTile key={p.identity} participant={p} speaking={speakingIds.has(p.identity)} />
              ))}
              {status === "connecting" && participants.length === 0 && (
                <div className="flex aspect-video items-center justify-center rounded-xl bg-zinc-900 ring-1 ring-white/10">
                  <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {status !== "error" && (
        <div className="flex items-center justify-center gap-3 px-4 py-4">
          <button
            type="button"
            onClick={toggleMic}
            aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
            className={cn(controlBtn, micOn ? "bg-white/10 text-white hover:bg-white/20" : "bg-red-500 text-white hover:bg-red-600")}
          >
            {micOn ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={toggleCam}
            aria-label={camOn ? "Turn camera off" : "Turn camera on"}
            className={cn(controlBtn, camOn ? "bg-white/10 text-white hover:bg-white/20" : "bg-red-500 text-white hover:bg-red-600")}
          >
            {camOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
          </button>
          <button
            type="button"
            onClick={toggleScreen}
            aria-label={sharing ? "Stop screen share" : "Share screen"}
            className={cn(controlBtn, sharing ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-white/10 text-white hover:bg-white/20")}
          >
            <MonitorUp className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={handleEnd}
            aria-label="End call"
            className={cn(controlBtn, "bg-red-500 text-white hover:bg-red-600")}
          >
            <PhoneOff className="h-5 w-5" />
          </button>
        </div>
      )}
    </div>
  );
}
