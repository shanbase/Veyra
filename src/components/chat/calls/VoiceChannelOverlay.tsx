import { Mic, MicOff, Volume2, VolumeX, Phone, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { cn } from "@/lib/utils";

interface VoiceChannelOverlayProps {
  channelId: string;
  channelName: string;
  onLeave: () => void;
  onToggleMic: () => void;
  onToggleDeafen: () => void;
  micOn: boolean;
  deafened: boolean;
  participants: Array<{
    identity: string;
    name: string;
    avatarUrl?: string | null;
    isLocal: boolean;
    micEnabled: boolean;
    speaking: boolean;
  }>;
}

function VoiceChannelParticipant({ p }: { p: VoiceChannelOverlayProps["participants"][number] }) {
  const signed = useSignedChatUrl(p.avatarUrl);
  return (
    <div className={cn(
      "flex items-center gap-1.5 rounded-lg px-2 py-1 transition-colors",
      p.speaking
        ? "bg-emerald-500/20 border border-emerald-500/30"
        : "bg-white/5 hover:bg-white/10",
      p.isLocal && "ring-1 ring-white/20",
    )}
    title={p.name}
    >
      <Avatar className="h-7 w-7 flex-shrink-0">
        {signed && <AvatarImage src={signed} />}
        <AvatarFallback className="text-xs font-medium">
          {p.name?.[0]?.toUpperCase() || "?"}
        </AvatarFallback>
      </Avatar>
      <span className="truncate text-xs font-medium">{p.name}</span>
      {p.speaking && (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
      )}
      {!p.micEnabled && !p.speaking && (
        <span className="h-2 w-2 rounded-full bg-white/30" />
      )}
    </div>
  );
}

/**
 * Discord-style voice channel overlay. Non-intrusive floating card that shows
 * who's in the voice channel, lets you mute/deafen/leave, and displays speaking
 * indicators. No ring UI, no full-screen call — you keep chatting while in the
 * voice channel.
 */
export function VoiceChannelOverlay({
  channelId,
  channelName,
  onLeave,
  onToggleMic,
  onToggleDeafen,
  micOn,
  deafened,
  participants,
}: VoiceChannelOverlayProps) {
  const local = participants.find((p) => p.isLocal);
  const remote = participants.filter((p) => !p.isLocal);
  const speakingRemote = remote.filter((p) => p.speaking);

  return (
    <div className="fixed bottom-3 right-3 z-[65] w-[20rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-[1.75rem] border border-white/10 bg-zinc-950/95 text-white shadow-2xl backdrop-blur sm:bottom-4 sm:right-4">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-white/10">
        <div className="flex items-center gap-2">
          <Volume2 className="h-4 w-4 opacity-70" />
          <span className="text-sm font-semibold truncate">{channelName}</span>
        </div>
        <button
          type="button"
          onClick={onLeave}
          className="rounded-full p-1 text-muted-foreground hover:bg-red-500/20 hover:text-red-300 transition-colors"
          aria-label="Leave voice channel"
        >
          <Phone className="h-4 w-4" />
        </button>
      </div>

      {/* Controls */}
      <div className="px-3 py-2 border-b border-white/10 flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleMic}
          className={cn(
            "flex h-9 w-9 items-center justify-center rounded-full transition-all active:scale-95",
            micOn ? "bg-white/15 hover:bg-white/25 text-white" : "bg-red-500 hover:bg-red-600 text-white",
          )}
          aria-label={micOn ? "Mute microphone" : "Unmute microphone"}
        >
          {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={onToggleDeafen}
          className={cn(
            "flex h-9 w-9 items-center justify-center rounded-full transition-all active:scale-95",
            deafened ? "bg-white/15 hover:bg-white/25 text-white" : "bg-zinc-700 hover:bg-zinc-600 text-white/80",
          )}
          aria-label={deafened ? "Undeafen" : "Deafen"}
        >
          {deafened ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <div className="ml-auto text-[11px] text-white/60 flex items-center gap-1">
          <Users className="h-3.5 w-3.5" />
          <span>{participants.length}</span>
        </div>
      </div>

      {/* Occupants */}
      <div className="px-3 py-2">
        <div className="flex items-center gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-white/50">In voice channel</p>
        </div>
        <div className="flex flex-wrap gap-1.5 mt-2">
          {participants.map((p) => (
            <VoiceChannelParticipant key={p.identity} p={p} />
          ))}
          {participants.length === 0 && (
            <p className="text-xs text-white/50 italic">You're alone in here.</p>
          )}
        </div>
      </div>

      {/* Local user mute/deafen status footer */}
      <div className="px-3 py-2 border-t border-white/10 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={cn("h-2 w-2 rounded-full", micOn ? "bg-emerald-400" : "bg-red-400")} />
          <span className="text-xs text-white/70">
            {micOn ? "Mic on" : "Mic muted"}
          </span>
        </div>
        <span className="text-xs text-white/50">{deafened ? "Deafened" : "Undeafened"}</span>
      </div>
    </div>
  );
}
