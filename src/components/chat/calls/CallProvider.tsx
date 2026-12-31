import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { startRingtone, startRingback } from "@/lib/media/callTones";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import type { CallSignal } from "@/hooks/usePresence";
import {
  callAction,
  getCallState,
  startCallSession,
  type CallSessionInfo,
} from "@/lib/calls/callApi";
import {
  canUseFullScreenIntent,
  consumeAcceptedNativeCall,
  dismissNativeCallRing,
  getNativeCrashReport,
  nativeCallBridgeAvailable,
  setNativeOngoingCall,
  clearNativeOngoingCall,
} from "@/lib/calls/nativeCallBridge";
import { AttachedTrack, CallView, formatDuration, ParticipantAvatar } from "./CallView";
import { VoiceChannelOverlay } from "./VoiceChannelOverlay";
import { useCallRoom } from "./useCallRoom";

export interface ActiveCall {
  key: string;
  video: boolean;
  conversationId?: string;
  channelId?: string;
  /** Authoritative call_sessions id — present for DM/group calls. */
  callId?: string | null;
  title: string;
  /** Peer/caller photo for the waiting hero before any tile has video. */
  avatarUrl?: string | null;
  initiator: boolean;
}

export interface IncomingCallState {
  conversationId: string;
  video: boolean;
  name?: string;
  callerId?: string;
  callId?: string;
}

interface CallContextValue {
  activeCall: ActiveCall | null;
  incomingCall: IncomingCallState | null;
  minimized: boolean;
  setMinimized: (m: boolean) => void;
  startConversationCall: (args: { conversationId: string; video: boolean; title: string; avatarUrl?: string | null }) => void;
  joinVoice: (channelId: string, title: string) => void;
  endCall: () => void;
  acceptIncoming: () => void;
  declineIncoming: () => void;
  handleSignal: (conversationId: string, signal: CallSignal) => void;
  /** Pull the authoritative call state for a conversation (resume/rejoin). */
  refreshCallState: (conversationId: string) => void;
}

const CallContext = createContext<CallContextValue | null>(null);

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCall must be used within CallProvider");
  return ctx;
}

type Room = ReturnType<typeof useCallRoom>;

// Best-effort profile photo for the waiting hero / accepted-call title.
// Tiles get avatars from token metadata; this only covers the pre-join
// hero where no remote participant exists yet.
async function fetchProfileAvatarUrl(userId: string | undefined | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data } = await supabase.from("profiles").select("avatar_url").eq("id", userId).maybeSingle();
    const url = (data as { avatar_url?: string | null } | null)?.avatar_url;
    return url || null;
  } catch {
    return null;
  }
}

function MinimizedCallCard({
  room,
  title,
  onExpand,
  onEnd,
}: {
  room: Room;
  title: string;
  onExpand: () => void;
  onEnd: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!room.hasRemote) return;
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [room.hasRemote]);

  const remote = room.participants.find((p) => !p.isLocal);
  const focal = remote || room.participants.find((p) => p.isLocal);
  const speaking = focal ? room.speakingIds.has(focal.identity) : false;

  const smallBtn = "flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full transition-all active:scale-95";

  return (
    <div className="fixed bottom-[4.75rem] right-3 z-[65] w-[18.5rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-[1.75rem] border border-white/10 bg-zinc-950/95 text-white shadow-2xl backdrop-blur sm:bottom-4 sm:right-4">
      <button type="button" onClick={onExpand} className="relative block h-36 w-full bg-zinc-900" aria-label="Open call">
        {room.status === "error" ? (
          <span className="flex h-full items-center justify-center px-4 text-center text-xs text-red-300">
            {room.error || "Call failed"}
          </span>
        ) : focal?.cameraTrack ? (
          <AttachedTrack track={focal.cameraTrack} kind="video" mirror={focal.isLocal} />
        ) : (
          <span className="flex h-full items-center justify-center">
            <span
              className={cn(
                "block h-16 w-16 overflow-hidden rounded-full transition-shadow",
                speaking && "ring-[3px] ring-emerald-400",
              )}
            >
              <ParticipantAvatar
                name={focal?.name || title}
                avatarUrl={focal?.avatarUrl}
                initialClassName="text-2xl"
              />
            </span>
          </span>
        )}
        {room.reconnecting && room.status !== "error" && (
          <span className="absolute right-2 top-2 flex items-center gap-1 rounded-full bg-amber-500/90 px-2 py-0.5 text-[10px] font-semibold text-amber-950">
            <Loader2 className="h-3 w-3 animate-spin" /> Reconnecting
          </span>
        )}
      </button>
      {/* Remote audio must stay attached while minimized (esp. group calls). */}
      {room.participants
        .filter((p) => p.audioTrack)
        .map((p) => (
          <AttachedTrack key={p.identity} track={p.audioTrack} kind="audio" />
        ))}
      <div className="flex items-center gap-1.5 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{title}</p>
          <p className="flex items-center gap-1.5 text-[11px] text-white/60">
            {room.status === "connecting" && (
              <>
                <Loader2 className="h-3 w-3 animate-spin" /> Connecting…
              </>
            )}
            {room.status === "connected" && !room.hasRemote && "Waiting for others…"}
            {room.status === "connected" && room.hasRemote && (
              <>
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {formatDuration(elapsed)}
              </>
            )}
            {room.status === "error" && "Call failed"}
          </p>
        </div>
        <button
          type="button"
          onClick={room.toggleMic}
          aria-label={room.micOn ? "Mute microphone" : "Unmute microphone"}
          className={cn(smallBtn, room.micOn ? "bg-white/15 hover:bg-white/25" : "bg-red-500 hover:bg-red-600")}
        >
          {room.micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={room.toggleCam}
          aria-label={room.camOn ? "Turn camera off" : "Turn camera on"}
          className={cn(smallBtn, room.camOn ? "bg-white/15 hover:bg-white/25" : "bg-zinc-700 text-white/70")}
        >
          {room.camOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
        </button>
        {room.camOn && room.hasCameraChoice && (
          <button
            type="button"
            onClick={room.switchCamera}
            aria-label="Switch camera"
            title="Switch camera"
            className={cn(smallBtn, "bg-white/15 hover:bg-white/25")}
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onExpand}
          aria-label="Expand call"
          className={cn(smallBtn, "bg-white/15 hover:bg-white/25")}
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onEnd}
          aria-label="End call"
          className={cn(smallBtn, "w-11 bg-red-500 hover:bg-red-600")}
        >
          <PhoneOff className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function IncomingCallScreen({
  incoming,
  onAccept,
  onDecline,
}: {
  incoming: IncomingCallState;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const [profile, setProfile] = useState<{
    display_name?: string | null;
    username?: string | null;
    avatar_url?: string | null;
  } | null>(null);

  useEffect(() => {
    // Cancel any in-flight vibration pattern when the screen goes away
    // (decline/accept/timeout) — a one-shot pattern started on mount must
    // not outlive the call it announced.
    return () => {
      try {
        navigator.vibrate?.(0);
      } catch {
        /* unsupported */
      }
    };
  }, []);

  useEffect(() => {
    if (!incoming.callerId) return;
    let cancelled = false;
    supabase
      .from("profiles")
      .select("display_name, username, avatar_url")
      .eq("id", incoming.callerId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setProfile(data as typeof profile);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [incoming.callerId]);

  const displayName = profile?.display_name || incoming.name || profile?.username || "Someone";
  const initial = (displayName?.[0] || "?").toUpperCase();

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-zinc-950 text-white">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(88,101,242,0.35),transparent_60%)]" />
      {profile?.avatar_url && (
        <img
          src={profile.avatar_url}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-20 blur-2xl"
        />
      )}
      <div className="relative flex flex-col items-center pt-[16vh]">
        <div className="relative h-40 w-40">
          <span className="absolute inset-0 animate-ping rounded-full border-2 border-white/30 [animation-duration:1.6s]" />
          <span className="absolute inset-0 animate-ping rounded-full border-2 border-white/20 [animation-delay:0.5s] [animation-duration:1.6s]" />
          <Avatar className="relative h-full w-full ring-4 ring-white/20">
            <AvatarImage src={profile?.avatar_url || undefined} />
            <AvatarFallback className="bg-primary/30 text-5xl font-bold text-white">{initial}</AvatarFallback>
          </Avatar>
        </div>
        <p className="mt-6 max-w-[85vw] truncate text-4xl font-bold">{displayName}</p>
        <p className="mt-1.5 flex items-center gap-2 text-sm text-white/60">
          {incoming.video ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
          Incoming {incoming.video ? "video" : "voice"} call…
        </p>
      </div>
      <div className="flex-1" />
      <div className="relative flex items-start justify-center gap-16 px-6 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onDecline}
            aria-label="Decline call"
            className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full bg-red-500 shadow-lg transition-all hover:bg-red-400 active:scale-95"
          >
            <Phone className="h-7 w-7 rotate-[135deg]" />
          </button>
          <span className="text-xs font-medium text-white/70">Decline</span>
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={onAccept}
            aria-label="Answer call"
            className="flex h-[4.5rem] w-[4.5rem] animate-pulse items-center justify-center rounded-full bg-emerald-500 shadow-lg transition-all [animation-duration:1.6s] hover:bg-emerald-400 active:scale-95"
          >
            {incoming.video ? <Video className="h-7 w-7" /> : <Phone className="h-7 w-7" />}
          </button>
          <span className="text-xs font-medium text-white/70">Answer</span>
        </div>
      </div>
    </div>
  );
}

function ActiveCallSession({
  call,
  minimized,
  onMinimize,
  onExpand,
  onEnd,
  onRemoteJoined,
  onRetry,
}: {
  call: ActiveCall;
  minimized: boolean;
  onMinimize: () => void;
  onExpand: () => void;
  onEnd: () => void;
  onRemoteJoined: () => void;
  onRetry: () => void;
}) {
  const room = useCallRoom({
    tokenRequest: call.channelId
      ? { channel_id: call.channelId }
      : { conversation_id: call.conversationId, call_id: call.callId || undefined },
    startWithVideo: call.video,
    initiator: call.initiator,
    onRemoteJoined,
  });

  const [deafened, setDeafened] = useState(false);
  const toggleDeafen = useCallback(() => setDeafened((d) => !d), []);

  const leaveRoom = room.leave;
  const handleEnd = useCallback(() => {
    leaveRoom();
    onEnd();
  }, [leaveRoom, onEnd]);

  // Voice channels use a Discord-style non-intrusive overlay instead of the
  // full-screen Messenger-style CallView. Group/1-to-1 calls keep CallView.
  const isVoiceChannel = !!call.channelId;
  const voiceParticipants = useMemo(
    () =>
      room.participants.map((p) => ({
        identity: p.identity,
        name: p.name,
        avatarUrl: p.avatarUrl,
        isLocal: p.isLocal,
        micEnabled: p.micEnabled,
        speaking: room.speakingIds.has(p.identity),
      })),
    [room.participants, room.speakingIds],
  );

  if (minimized) {
    return <MinimizedCallCard room={room} title={call.title} onExpand={onExpand} onEnd={handleEnd} />;
  }

  // Voice channels use a Discord-style non-intrusive overlay instead of the
  // full-screen Messenger-style CallView. Group/1-to-1 calls keep CallView.
  if (isVoiceChannel) {
    return (
      <VoiceChannelOverlay
        channelId={call.channelId}
        channelName={call.title}
        onLeave={handleEnd}
        onToggleMic={room.toggleMic}
        onToggleDeafen={toggleDeafen}
        micOn={room.micOn}
        deafened={deafened}
        participants={voiceParticipants}
      />
    );
  }

  return (
    <CallView
      status={room.status}
      error={room.error}
      reconnecting={room.reconnecting}
      publishNotice={room.publishNotice}
      participants={room.participants}
      speakingIds={room.speakingIds}
      micOn={room.micOn}
      camOn={room.camOn}
      sharing={room.sharing}
      hasRemote={room.hasRemote}
      hasCameraChoice={room.hasCameraChoice}
      toggleMic={room.toggleMic}
      toggleCam={room.toggleCam}
      switchCamera={room.switchCamera}
      toggleScreen={room.toggleScreen}
      title={call.title}
      titleAvatarUrl={call.avatarUrl}
      waitingLabel={call.channelId ? "Waiting for others to join…" : undefined}
      onEnd={handleEnd}
      onMinimize={onMinimize}
      onRetry={onRetry}
    />
  );
}

const RING_TIMEOUT_MS = 45_000;

export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallState | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [crashReport, setCrashReport] = useState<string | null>(null);
  const [sessionNonce, setSessionNonce] = useState(0);

  const activeCallRef = useRef(activeCall);
  activeCallRef.current = activeCall;
  const incomingRef = useRef(incomingCall);
  incomingRef.current = incomingCall;
  const startingCallRef = useRef(false);
  const meId = (user as { id?: string } | null)?.id || "";

  const ringtoneStopRef = useRef<(() => void) | null>(null);
  const ringbackStopRef = useRef<(() => void) | null>(null);
  const incomingTimerRef = useRef<number | null>(null);
  const ringExpireTimerRef = useRef<number | null>(null);
  // Generation guard for the async ringtone start in raiseIncoming: the
  // bridge check resolves after arbitrary delay, and a decline/settle that
  // lands first must not be followed by a resurrected ringtone + repeating
  // vibration with nobody left to stop it. stopTones bumps the generation;
  // the async start only proceeds when its captured generation still
  // matches.
  const ringGenerationRef = useRef(0);

  const stopTones = useCallback(() => {
    ringGenerationRef.current += 1;
    ringtoneStopRef.current?.();
    ringtoneStopRef.current = null;
    if (incomingTimerRef.current) {
      window.clearTimeout(incomingTimerRef.current);
      incomingTimerRef.current = null;
    }
  }, []);

  const stopRingback = useCallback(() => {
    ringbackStopRef.current?.();
    ringbackStopRef.current = null;
  }, []);

  const clearRingExpire = useCallback(() => {
    if (ringExpireTimerRef.current) {
      window.clearTimeout(ringExpireTimerRef.current);
      ringExpireTimerRef.current = null;
    }
  }, []);

  const raiseIncoming = useCallback(
    (inc: IncomingCallState) => {
      if (activeCallRef.current) return;
      const cur = incomingRef.current;
      if (cur?.conversationId === inc.conversationId) {
        // Same conversation: a duplicate is ignored, but a session-backed
        // callId upgrades a signal-raised ring and a *different* callId means
        // a new call superseded the old one.
        if (!inc.callId || cur.callId === inc.callId || !cur.callId) {
          if (inc.callId && !cur.callId) setIncomingCall({ ...cur, callId: inc.callId });
          return;
        }
      }
      stopTones();
      setIncomingCall(inc);
      const ringGeneration = ringGenerationRef.current;
      incomingTimerRef.current = window.setTimeout(() => {
        stopTones();
        setIncomingCall(null);
      }, RING_TIMEOUT_MS);
      // When the native Android ring is already sounding (app backgrounded),
      // don't double the ringtone — the native service owns it until the
      // call resolves.
      void nativeCallBridgeAvailable().then((info) => {
        if (ringGeneration !== ringGenerationRef.current) return;
        if (info?.nativeCallActive) return;
        ringtoneStopRef.current = startRingtone();
      });
      try {
        navigator.vibrate?.([250, 120, 250]);
      } catch {
        /* unsupported */
      }
    },
    [stopTones],
  );

  const sendSignalDirect = useCallback(
    async (conversationId: string, kind: "declined") => {
      const uid = (user as { id?: string } | null)?.id;
      if (!uid) return;
      const ch = supabase.channel(`presence:${conversationId}`);
      try {
        await new Promise<void>((resolve) => {
          const t = window.setTimeout(resolve, 1800);
          ch.subscribe((status) => {
            if (status === "SUBSCRIBED") {
              window.clearTimeout(t);
              resolve();
            }
          });
        });
        await Promise.resolve(
          ch.send({
            type: "broadcast",
            event: "veyra-call",
            payload: {
              kind,
              user_id: uid,
              name:
                (user as { display_name?: string; username?: string } | null)?.display_name ||
                (user as { display_name?: string; username?: string } | null)?.username,
            },
          }),
        ).catch(() => undefined);
      } catch {
        /* best effort */
      }
      await supabase.removeChannel(ch).catch(() => undefined);
    },
    [user],
  );

  const handleSignal = useCallback(
    (conversationId: string, signal: CallSignal) => {
      if (signal.kind === "incoming") {
        raiseIncoming({
          conversationId,
          video: !!signal.video,
          name: signal.name,
          callerId: signal.user_id,
        });
      } else {
        stopTones();
        stopRingback();
        setIncomingCall((cur) => (cur?.conversationId === conversationId ? null : cur));
        if (activeCallRef.current?.conversationId === conversationId) {
          setActiveCall(null);
          toast({ title: "Call declined" });
        }
      }
    },
    [raiseIncoming, stopTones, stopRingback, toast],
  );

  // Authoritative call state: call_sessions changes fan out to every
  // conversation member's realtime topic, so all devices converge on the
  // same ring/answer/end outcome — this is what fixes hang-up desync.
  const applySessionChange = useCallback(
    (call: CallSessionInfo) => {
      const state = String(call.state || "");
      const mine = incomingRef.current;
      const active = activeCallRef.current;
      if (state === "ringing") {
        if (call.caller_id === meId) return;
        // Group call: another member's per-user decline rides along on the
        // still-ringing session. If that member is me (declined on another
        // device), stop ringing here too; everyone else ignores it.
        if (call.declined_user_id && call.declined_user_id === meId) {
          stopTones();
          setIncomingCall((cur) => (cur?.conversationId === call.conversation_id ? null : cur));
          void dismissNativeCallRing();
          return;
        }
        if (active?.callId === call.id) return;
        raiseIncoming({
          conversationId: call.conversation_id,
          video: !!call.video,
          callerId: call.caller_id,
          callId: call.id,
        });
        return;
      }
      if (state === "active") {
        // Someone answered — stop ringing locally and cancel the ring timeout.
        clearRingExpire();
        if (mine?.callId === call.id || mine?.conversationId === call.conversation_id) {
          stopTones();
          setIncomingCall(null);
          void dismissNativeCallRing();
        }
        return;
      }
      if (["ended", "declined", "missed", "cancelled"].includes(state)) {
        const wasIncoming = mine && (mine.callId === call.id || mine.conversationId === call.conversation_id);
        const wasActive = active && (active.callId === call.id || (!active.channelId && active.conversationId === call.conversation_id));
        if (wasIncoming) {
          stopTones();
          setIncomingCall(null);
          void dismissNativeCallRing();
          if (state === "missed") toast({ title: "Missed call" });
          else if (state === "declined") toast({ title: "Call declined" });
        }
        if (wasActive) {
          stopTones();
          stopRingback();
          setActiveCall(null);
          clearRingExpire();
          clearNativeOngoingCall();
          void dismissNativeCallRing();
          if (state === "missed") toast({ title: "Missed call" });
          else toast({ title: "Call ended" });
        }
      }
    },
    [meId, raiseIncoming, stopTones, stopRingback, toast, clearRingExpire],
  );

  useEffect(() => {
    if (!user?.id) return;
    const channel = supabase.channel(`call-sessions:${user.id}`);
    channel
      .on("postgres_changes", { event: "*", schema: "public", table: "call_sessions" }, (payload) => {
        const record = (payload.new || payload.old) as CallSessionInfo | undefined;
        if (record?.id && record?.conversation_id) applySessionChange(record);
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [user?.id, applySessionChange]);

  // Cold-start handoff: the user accepted the call from the native Android
  // incoming-call UI before React existed.
  useEffect(() => {
    if (!meId) return;
    let cancelled = false;
    void consumeAcceptedNativeCall().then(async (accepted) => {
      if (cancelled || !accepted?.call_id || !accepted.conversation_id) return;
      try {
        const state = await getCallState(accepted.conversation_id);
        if (cancelled) return;
        if (state && state.state === "active") {
          setActiveCall({
            key: `conv:${accepted.conversation_id}`,
            video: !!accepted.video,
            conversationId: accepted.conversation_id,
            callId: accepted.call_id,
            initiator: false,
            title: accepted.caller_name || "Call",
          });
          setMinimized(false);
          void fetchProfileAvatarUrl(accepted.caller_id).then((avatarUrl) => {
            if (avatarUrl) {
              setActiveCall((cur) =>
                cur && cur.callId === accepted.call_id ? { ...cur, avatarUrl } : cur,
              );
            }
          });
        }
      } catch { void 0; }
    });
    return () => {
      cancelled = true;
    };
  }, [meId]);

  // FCM push taps (app closed/backgrounded): "veyra:incoming-call-push" is
  // dispatched by pushNotifications.ts when the user taps a call push.
  useEffect(() => {
    const onPush = (e: Event) => {
      const detail = (e as CustomEvent<Record<string, unknown>>).detail;
      const conversationId = String(detail?.conversationId || "");
      if (!conversationId) return;
      raiseIncoming({
        conversationId,
        video: detail.video === true,
        name: typeof detail.callerName === "string" && detail.callerName ? detail.callerName : undefined,
        callId: typeof detail.callId === "string" && detail.callId ? detail.callId : undefined,
      });
    };
    window.addEventListener("veyra:incoming-call-push", onPush);
    return () => window.removeEventListener("veyra:incoming-call-push", onPush);
  }, [raiseIncoming]);

  const startConversationCall = useCallback(
    ({ conversationId, video, title, avatarUrl }: { conversationId: string; video: boolean; title: string; avatarUrl?: string | null }) => {
      if (activeCallRef.current || startingCallRef.current) return;
      startingCallRef.current = true;
      stopTones();
      setIncomingCall(null);
      ringbackStopRef.current = startRingback();
      void (async () => {
        let callId: string | null = null;
        try {
          const session = await startCallSession(conversationId, video);
          callId = session.call_id || null;
        } catch {
          callId = null; // legacy path still works without a session
        } finally {
          startingCallRef.current = false;
        }
        if (!callId) {
          // No session (older server or failure): fall back to the previous
          // direct LiveKit + broadcast flow.
          setActiveCall({ key: `conv:${conversationId}`, video, conversationId, initiator: true, title, avatarUrl });
          return;
        }
        setActiveCall({
          key: `conv:${conversationId}`,
          video,
          conversationId,
          callId,
          initiator: true,
          title,
          avatarUrl,
        });
        // If nobody answers, expire the ring server-side.
        const expireCallId = callId;
        clearRingExpire();
        ringExpireTimerRef.current = window.setTimeout(() => {
          void callAction(expireCallId, "expire").catch(() => undefined);
        }, RING_TIMEOUT_MS);
      })();
      setMinimized(false);
    },
    [stopTones, clearRingExpire],
  );

  const joinVoice = useCallback(
    (channelId: string, title: string) => {
      if (activeCallRef.current?.channelId === channelId) {
        setMinimized(false);
        return;
      }
      stopTones();
      stopRingback();
      setIncomingCall(null);
      setActiveCall({ key: `voice:${channelId}`, video: false, channelId, initiator: false, title });
      setMinimized(false);
    },
    [stopTones, stopRingback],
  );

  const endCall = useCallback(() => {
    const call = activeCallRef.current;
    stopTones();
    stopRingback();
    clearRingExpire();
    setIncomingCall(null);
    setActiveCall(null);
    clearNativeOngoingCall();
    void dismissNativeCallRing();
    if (call?.callId) void callAction(call.callId, "end").catch(() => undefined);
  }, [stopTones, stopRingback, clearRingExpire]);

  const acceptIncoming = useCallback(() => {
    const inc = incomingRef.current;
    if (!inc) return;
    stopTones();
    void dismissNativeCallRing();
    setIncomingCall(null);
    if (inc.callId) void callAction(inc.callId, "accept").catch(() => undefined);
    setActiveCall({
      key: `conv:${inc.conversationId}`,
      video: inc.video,
      conversationId: inc.conversationId,
      callId: inc.callId || null,
      initiator: false,
      title: inc.name || "Someone",
    });
    setMinimized(false);
    // Waiting hero photo: tiles get caller's avatar from token metadata
    // once connected; fetch now so it is there from the first frame.
    if (inc.callerId) {
      void fetchProfileAvatarUrl(inc.callerId).then((avatarUrl) => {
        if (!avatarUrl) return;
        setActiveCall((cur) =>
          cur && cur.conversationId === inc.conversationId && cur.callId === (inc.callId || null)
            ? { ...cur, avatarUrl }
            : cur,
        );
      });
    }
  }, [stopTones]);

  const declineIncoming = useCallback(() => {
    const inc = incomingRef.current;
    stopTones();
    void dismissNativeCallRing();
    setIncomingCall(null);
    if (inc?.callId) void callAction(inc.callId, "decline").catch(() => undefined);
    if (inc) void sendSignalDirect(inc.conversationId, "declined");
  }, [stopTones, sendSignalDirect]);

  // Re-sync a conversation's call state — used when opening a chat so a
  // ringing/active call resumes even if this device missed the broadcast.
  const refreshCallState = useCallback(
    (conversationId: string) => {
      // Never clobber an existing active call — e.g. a voice channel call
      // with channelId must not be replaced by a DM-style call without one.
      if (activeCallRef.current) return;
      void getCallState(conversationId)
        .then((call) => {
          if (!call) return;
          if (call.state === "ringing" && call.caller_id !== meId) {
            raiseIncoming({
              conversationId: call.conversation_id,
              video: !!call.video,
              callerId: call.caller_id,
              callId: call.id,
            });
          } else if (call.state === "active" && !activeCallRef.current) {
            setActiveCall((cur) => {
              if (cur) return cur;
              return {
                key: `conv:${call.conversation_id}`,
                video: !!call.video,
                conversationId: call.conversation_id,
                callId: call.id,
                initiator: call.caller_id === meId,
                title: "Call",
              };
            });
            // Resume a call discovered while opening this chat as minimized so the
            // messages stay visible; the user can expand from the call card. Forcing
            // full-screen CallView here takes over the DM and, for a stale active
            // session whose end action never landed, shows a dead call screen with
            // no way back to the conversation.
            setMinimized(true);
            void fetchProfileAvatarUrl(call.caller_id === meId ? null : call.caller_id).then((avatarUrl) => {
              if (avatarUrl) {
                setActiveCall((cur) => {
                  if (!cur) return cur;
                  return cur.callId === call.id ? { ...cur, avatarUrl } : cur;
                });
              }
            });
          }
        })
        .catch(() => undefined);
    },
    [meId, raiseIncoming],
  );

  // Surface the last native crash (captured by VeyraApp's logger) once —
  // copyable so it can be pasted into a bug report without adb/logcat.
  useEffect(() => {
    if (!meId) return;
    let cancelled = false;
    void getNativeCrashReport().then((report) => {
      if (!cancelled && report) setCrashReport(report);
    });
    return () => {
      cancelled = true;
    };
  }, [meId]);

  // Persistent ongoing-call card: keep the native notification in sync while
  // a call is live (Android background), clear it the moment it ends.
  useEffect(() => {
    if (!activeCall) {
      void clearNativeOngoingCall();
      return;
    }
    void setNativeOngoingCall(activeCall.title, activeCall.video);
    return () => {
      void clearNativeOngoingCall();
    };
  }, [activeCall]);

  // Android 14+ sideloaded full-screen-intent nudge (once): without the
  // grant the native incoming-call screen cannot cover the lockscreen.
  useEffect(() => {
    if (!meId) return;
    try {
      if (localStorage.getItem("veyra:fsi-prompted-v1")) return;
    } catch {
      return;
    }
    let cancelled = false;
    void canUseFullScreenIntent().then((granted) => {
      if (cancelled || granted !== false) return;
      try {
        localStorage.setItem("veyra:fsi-prompted-v1", "1");
      } catch {
        /* storage unavailable */
      }
      toast({
        title: "Allow full-screen calls",
        description:
          "Android may hide incoming calls on your lock screen. Enable full-screen calls for Veyra in system Settings to answer calls like a phone call.",
      });
    });
    return () => {
      cancelled = true;
    };
  }, [meId, toast]);

  const value: CallContextValue = {
    activeCall,
    incomingCall,
    minimized,
    setMinimized,
    startConversationCall,
    joinVoice,
    endCall,
    acceptIncoming,
    declineIncoming,
    handleSignal,
    refreshCallState,
  };

  return (
    <CallContext.Provider value={value}>
      {children}
      {activeCall && (
        <ActiveCallSession
          key={`${activeCall.key}:${sessionNonce}`}
          call={activeCall}
          minimized={minimized}
          onMinimize={() => setMinimized(true)}
          onExpand={() => setMinimized(false)}
          onEnd={endCall}
          onRemoteJoined={stopRingback}
          onRetry={() => setSessionNonce((n) => n + 1)}
        />
      )}
      {incomingCall && !activeCall && (
        <IncomingCallScreen incoming={incomingCall} onAccept={acceptIncoming} onDecline={declineIncoming} />
      )}
      {crashReport && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4">
          <div className="max-h-[80vh] w-full max-w-lg overflow-hidden rounded-3xl bg-zinc-950 text-white shadow-2xl ring-1 ring-white/15">
            <div className="px-5 pb-2 pt-5">
              <p className="text-base font-semibold">Last crash report</p>
              <p className="mt-1 text-sm text-white/60">
                Veyra captured this crash on Android. Copy it and send it to the developer.
              </p>
            </div>
            <pre className="mx-5 max-h-[45vh] overflow-auto whitespace-pre-wrap rounded-xl bg-white/5 p-3 text-[10px] leading-relaxed text-white/80">
              {crashReport}
            </pre>
            <div className="flex justify-end gap-2 px-5 py-4">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(crashReport);
                    toast({ title: "Crash report copied" });
                  } catch {
                    toast({ title: "Copy failed — screenshot the report instead" });
                  }
                }}
                className="rounded-full bg-white px-4 py-2 text-sm font-medium text-zinc-900 transition-colors hover:bg-zinc-200"
              >
                Copy report
              </button>
              <button
                type="button"
                onClick={() => setCrashReport(null)}
                className="rounded-full bg-white/10 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/20"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}
    </CallContext.Provider>
  );
}
