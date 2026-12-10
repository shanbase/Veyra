import { useCallback, useEffect, useRef, useState } from "react";
import {
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  ConnectionState,
  type AudioCaptureOptions,
  type Participant,
  type Track as TrackType,
  type VideoCaptureOptions,
} from "livekit-client";
import { fetchCallToken } from "@/lib/calls/callToken";
import { parseCallParticipantMetadata } from "@/lib/calls/callMetadata";
import { ensureCallMediaPermissions } from "@/lib/calls/nativeCallBridge";

export interface CallTileParticipant {
  identity: string;
  name: string;
  /** Profile photo from token metadata; null when the user has none. */
  avatarUrl?: string | null;
  isLocal: boolean;
  micEnabled: boolean;
  cameraTrack?: TrackType;
  screenTrack?: TrackType;
  audioTrack?: TrackType;
}

export type CallStatus = "connecting" | "connected" | "error";

interface UseCallRoomOptions {
  tokenRequest: { conversation_id?: string; channel_id?: string; call_id?: string };
  startWithVideo: boolean;
  /** True only for the caller starting a DM/group call (triggers FCM ring). */
  initiator?: boolean;
  onRemoteJoined?: () => void;
}

function liveVideoTrack(
  p: Participant,
  source: Track.Source.Camera | Track.Source.ScreenShare,
): TrackType | undefined {
  const track = p.getTrackPublication(source)?.track;
  // A muted publication still carries a track object; rendering it shows
  // a black frame instead of the avatar fallback, so muted counts as off.
  if (!track || (track as { isMuted?: boolean }).isMuted) return undefined;
  return track;
}

function buildTiles(room: Room): CallTileParticipant[] {
  const all: Participant[] = [room.localParticipant, ...Array.from(room.remoteParticipants.values())];
  return all.map((p) => {
    const meta = parseCallParticipantMetadata(p.metadata);
    return {
      identity: p.identity,
      name: p.name || p.identity,
      avatarUrl: meta.avatar_url || null,
      isLocal: p.isLocal,
      micEnabled: p.isMicrophoneEnabled,
      cameraTrack: liveVideoTrack(p, Track.Source.Camera),
      screenTrack: liveVideoTrack(p, Track.Source.ScreenShare),
      audioTrack: p.isLocal ? undefined : p.getTrackPublication(Track.Source.Microphone)?.track,
    };
  });
}

function isCancelledPublication(err: unknown): boolean {
  return err instanceof Error && err.message.includes("Cancelled publication");
}

function friendlyError(err: unknown, kind: "camera" | "microphone" | "screen"): string {
  const name = (err as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    if (kind === "camera") return "Camera permission denied — allow camera access in your browser/app settings.";
    if (kind === "microphone") return "Microphone permission denied — allow microphone access in your browser/app settings.";
    return "Screen share permission denied.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return kind === "camera" ? "No camera found on this device." : "No microphone found on this device.";
  }
  if (kind === "camera") return "Couldn't turn your camera on. It may be in use by another app.";
  if (kind === "microphone") return "Couldn't toggle your microphone.";
  return "Couldn't toggle screen share.";
}

// Capture options are FLAT LiveKit shapes (AudioCaptureOptions /
// VideoCaptureOptions) — wrapping them in {audio:{...}} / {video:{...}}
// was silently ignored by the SDK (echo cancellation and the mobile
// camera cap never applied).
//
// Phones and desktops capture 1080p@60 (ideal — devices fall back to
// whatever modes their HAL offers): Android WebView ignores portrait
// resolution requests and delivers landscape sensor modes anyway
// (verified on-device), so requesting 720×1280 only buys a
// cropped/downscaled frame. Capture the sharpest landscape frame the
// sensor offers; the Messenger-style "held at arm's length" framing is
// then applied receiver-side in CallView (zoomed-out contain over a
// blurred fill), which works for every source aspect.
function isCoarsePointer(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
}

function cameraCaptureOptions(): VideoCaptureOptions {
  return { facingMode: "user", resolution: { width: 1920, height: 1080 }, frameRate: { ideal: 60 } };
}

const MIC_CAPTURE_OPTIONS: AudioCaptureOptions = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export function useCallRoom({ tokenRequest, startWithVideo, initiator = false, onRemoteJoined }: UseCallRoomOptions) {
  const [status, setStatus] = useState<CallStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [participants, setParticipants] = useState<CallTileParticipant[]>([]);
  const [speakingIds, setSpeakingIds] = useState<Set<string>>(new Set());
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(startWithVideo);
  const [sharing, setSharing] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [publishNotice, setPublishNotice] = useState<string | null>(null);

  const roomRef = useRef<Room | null>(null);
  const joinedOnceRef = useRef(false);
  const intentionalLeaveRef = useRef(false);
  const onRemoteJoinedRef = useRef(onRemoteJoined);
  onRemoteJoinedRef.current = onRemoteJoined;
  const startWithVideoRef = useRef(startWithVideo);
  const initiatorRef = useRef(initiator);
  // Serializes every mic/camera/screen publish. Toggling faster than a
  // publish settles makes livekit-client cancel the pending publication,
  // which surfaces as unhandled "Cancelled publication" rejections — the
  // chain guarantees one device op at a time and every rejection is caught.
  const opChainRef = useRef<Promise<void>>(Promise.resolve());
  const enqueue = useCallback((op: () => Promise<void>): Promise<void> => {
    const run = opChainRef.current.then(op, op);
    opChainRef.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run.catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: MIC_CAPTURE_OPTIONS,
      videoCaptureDefaults: cameraCaptureOptions(),
      publishDefaults: {
        simulcast: true,
        dtx: true,
        red: true,
        // 64kbps Opus voice — well above the 32kbps speech preset, still
        // cheap next to video. DTX drops silence toward zero regardless.
        audioPreset: { maxBitrate: 64_000 },
        videoEncoding: {
          maxBitrate: isCoarsePointer() ? 3_200_000 : 4_500_000,
          maxFramerate: 60,
        },
        videoSimulcastLayers: [VideoPresets.h720, VideoPresets.h360, VideoPresets.h180],
        screenShareEncoding: { maxBitrate: 4_000_000, maxFramerate: 30 },
        // Talking heads are mostly static: balanced degradation gives up
        // a little frame rate before resolution, so faces stay sharp on
        // constrained uplinks instead of going soft at full fps.
        degradationPreference: "balanced",
      },
    });
    roomRef.current = room;

    const sync = () => {
      if (cancelled) return;
      setParticipants(buildTiles(room));
      setMicOn(room.localParticipant.isMicrophoneEnabled);
      setCamOn(room.localParticipant.isCameraEnabled);
      setSharing(!!room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track);
    };

    const handleRemoteJoined = () => {
      sync();
      if (!joinedOnceRef.current) {
        joinedOnceRef.current = true;
        onRemoteJoinedRef.current?.();
      }
    };

    room.on(RoomEvent.ParticipantConnected, handleRemoteJoined);
    room.on(RoomEvent.ParticipantDisconnected, sync);
    room.on(RoomEvent.TrackPublished, sync);
    room.on(RoomEvent.TrackUnpublished, sync);
    room.on(RoomEvent.TrackSubscribed, sync);
    room.on(RoomEvent.TrackUnsubscribed, sync);
    room.on(RoomEvent.LocalTrackPublished, sync);
    room.on(RoomEvent.LocalTrackUnpublished, sync);
    room.on(RoomEvent.TrackMuted, sync);
    room.on(RoomEvent.TrackUnmuted, sync);
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
      setSpeakingIds(new Set(speakers.map((s) => s.identity)));
    });
    room.on(RoomEvent.ConnectionStateChanged, (state) => {
      if (cancelled || intentionalLeaveRef.current) return;
      if (state === ConnectionState.Reconnecting || state === ConnectionState.Disconnected) {
        setReconnecting(true);
      } else if (state === ConnectionState.Connected) {
        setReconnecting(false);
        sync();
      }
    });
    room.on(RoomEvent.SignalConnected, sync);
    room.on(RoomEvent.Disconnected, () => {
      if (cancelled || intentionalLeaveRef.current) return;
      setReconnecting(false);
      setError("You were disconnected from the call.");
      setStatus("error");
    });

    (async () => {
      try {
        const { token, url, turn } = await fetchCallToken({
          ...tokenRequest,
          video: startWithVideoRef.current,
          initiator: initiatorRef.current,
        });
        if (cancelled) return;
        // Android: getUserMedia in the WebView can only succeed after the
        // runtime CAMERA/RECORD_AUDIO prompts are granted natively. Voice
        // calls only need the microphone.
        await ensureCallMediaPermissions(startWithVideoRef.current ? "both" : "microphone").catch(() => null);
        if (cancelled) return;
        await room.connect(url, token, {
          autoSubscribe: true,
          maxRetries: 2,
          ...(turn ? { rtcConfig: { iceServers: [turn] } } : {}),
        });
        if (cancelled) return;
        await enqueue(async () => {
          try {
            await room.localParticipant.setMicrophoneEnabled(true, MIC_CAPTURE_OPTIONS);
          } catch {
            setMicOn(false);
          }
          if (startWithVideoRef.current) {
            try {
              await room.localParticipant.setCameraEnabled(true, cameraCaptureOptions());
            } catch (e) {
              setCamOn(false);
              if (!isCancelledPublication(e)) setPublishNotice(friendlyError(e, "camera"));
            }
          }
        });
        if (cancelled) return;
        setStatus("connected");
        sync();
        void refreshCameraDevices();
        if (room.remoteParticipants.size > 0 && !joinedOnceRef.current) {
          joinedOnceRef.current = true;
          onRemoteJoinedRef.current?.();
        }
      } catch (e: any) {
        if (cancelled) return;
        setError(e?.message || "Could not connect to the call.");
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      intentionalLeaveRef.current = true;
      // Let any in-flight publish settle before disconnecting so unmounting
      // mid-toggle can't cancel a publication.
      void opChainRef.current
        .catch(() => undefined)
        .then(() => room.disconnect().catch(() => undefined));
      roomRef.current = null;
    };
    // Reconnect only when the target room actually changes (tokenRequest is
    // a fresh object every render; keying on the id strings keeps this stable).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenRequest.conversation_id, tokenRequest.channel_id, tokenRequest.call_id]);

  // Front/rear camera switching: cycle through enumerated video inputs via
  // LiveKit's active-device API (works on Android WebView and desktop).
  const cameraDevicesRef = useRef<MediaDeviceInfo[]>([]);
  const [hasCameraChoice, setHasCameraChoice] = useState(false);

  const refreshCameraDevices = useCallback(async () => {
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === "videoinput" && !!d.deviceId,
      );
      cameraDevicesRef.current = devices;
      setHasCameraChoice(devices.length > 1);
    } catch {
      cameraDevicesRef.current = [];
      setHasCameraChoice(false);
    }
  }, []);

  const toggleMic = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const next = !micOn;
    setMicOn(next);
    void enqueue(async () => {
      try {
        if (next) await ensureCallMediaPermissions("microphone").catch(() => null);
        await room.localParticipant.setMicrophoneEnabled(next, MIC_CAPTURE_OPTIONS);
        setPublishNotice(null);
      } catch (e) {
        if (isCancelledPublication(e)) return;
        setMicOn(!next);
        setPublishNotice(friendlyError(e, "microphone"));
      }
    });
  }, [micOn, enqueue]);

  const toggleCam = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const next = !camOn;
    setCamOn(next);
    void enqueue(async () => {
      try {
        if (next) {
          await ensureCallMediaPermissions("camera").catch(() => null);
          await room.localParticipant.setCameraEnabled(true, cameraCaptureOptions());
          void refreshCameraDevices();
        } else {
          await room.localParticipant.setCameraEnabled(false);
        }
        setPublishNotice(null);
      } catch (e) {
        if (isCancelledPublication(e)) return;
        setCamOn(!next);
        setPublishNotice(friendlyError(e, "camera"));
      }
    });
  }, [camOn, enqueue, refreshCameraDevices]);

  const toggleScreen = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const next = !sharing;
    setSharing(next);
    void enqueue(async () => {
      try {
        await room.localParticipant.setScreenShareEnabled(next);
        setPublishNotice(null);
      } catch (e) {
        if (isCancelledPublication(e)) return;
        setSharing(!next);
        setPublishNotice(friendlyError(e, "screen"));
      }
    });
  }, [sharing, enqueue]);

  const leave = useCallback(() => {
    intentionalLeaveRef.current = true;
    void enqueue(async () => {
      await roomRef.current?.disconnect().catch(() => undefined);
    });
  }, [enqueue]);

  const switchCamera = useCallback(() => {
    const room = roomRef.current;
    if (!room || !room.localParticipant.isCameraEnabled) return;
    void enqueue(async () => {
      try {
        if (!cameraDevicesRef.current.length) await refreshCameraDevices();
        const cameras = cameraDevicesRef.current;
        if (cameras.length < 2) return;
        // The published track's settings carry the active deviceId — more
        // reliable than Room.getActiveDevice across livekit-client versions.
        const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track?.mediaStreamTrack;
        const currentId = track?.getSettings?.().deviceId || "";
        const idx = cameras.findIndex((d) => d.deviceId === currentId);
        const next = cameras[(idx + 1) % cameras.length];
        await room.switchActiveDevice("videoinput", next.deviceId);
        setPublishNotice(null);
      } catch {
        // Device switch unsupported — ignore silently.
      }
    });
  }, [enqueue, refreshCameraDevices]);

  const hasRemote = participants.some((p) => !p.isLocal);

  return {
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
    hasCameraChoice,
    toggleMic,
    toggleCam,
    switchCamera,
    toggleScreen,
    leave,
  };
}
