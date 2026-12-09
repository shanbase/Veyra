import { useCallback, useEffect, useRef, useState } from "react";
import {
  Room,
  RoomEvent,
  Track,
  type Participant,
  type Track as TrackType,
} from "livekit-client";
import { fetchCallToken } from "@/lib/calls/callToken";

export interface CallTileParticipant {
  identity: string;
  name: string;
  isLocal: boolean;
  micEnabled: boolean;
  cameraTrack?: TrackType;
  screenTrack?: TrackType;
  audioTrack?: TrackType;
}

export type CallStatus = "connecting" | "connected" | "error";

interface UseCallRoomOptions {
  tokenRequest: { conversation_id?: string; channel_id?: string };
  startWithVideo: boolean;
  onRemoteJoined?: () => void;
}

function buildTiles(room: Room): CallTileParticipant[] {
  const all: Participant[] = [room.localParticipant, ...Array.from(room.remoteParticipants.values())];
  return all.map((p) => ({
    identity: p.identity,
    name: p.name || p.identity,
    isLocal: p.isLocal,
    micEnabled: p.isMicrophoneEnabled,
    cameraTrack: p.getTrackPublication(Track.Source.Camera)?.track,
    screenTrack: p.getTrackPublication(Track.Source.ScreenShare)?.track,
    audioTrack: p.isLocal ? undefined : p.getTrackPublication(Track.Source.Microphone)?.track,
  }));
}

export function useCallRoom({ tokenRequest, startWithVideo, onRemoteJoined }: UseCallRoomOptions) {
  const [status, setStatus] = useState<CallStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [participants, setParticipants] = useState<CallTileParticipant[]>([]);
  const [speakingIds, setSpeakingIds] = useState<Set<string>>(new Set());
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(startWithVideo);
  const [sharing, setSharing] = useState(false);

  const roomRef = useRef<Room | null>(null);
  const joinedOnceRef = useRef(false);
  const intentionalLeaveRef = useRef(false);
  const onRemoteJoinedRef = useRef(onRemoteJoined);
  onRemoteJoinedRef.current = onRemoteJoined;
  const startWithVideoRef = useRef(startWithVideo);

  useEffect(() => {
    let cancelled = false;
    const room = new Room({ adaptiveStream: true, dynacast: true });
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
    room.on(RoomEvent.Disconnected, () => {
      if (cancelled || intentionalLeaveRef.current) return;
      setError("You were disconnected from the call.");
      setStatus("error");
    });

    (async () => {
      try {
        const { token, url, turn } = await fetchCallToken({ ...tokenRequest, video: startWithVideoRef.current });
        if (cancelled) return;
        await room.connect(url, token, {
          autoSubscribe: true,
          maxRetries: 2,
          ...(turn ? { rtcConfig: { iceServers: [turn] } } : {}),
        });
        if (cancelled) return;
        await room.localParticipant.setMicrophoneEnabled(true).catch(() => undefined);
        if (startWithVideoRef.current) {
          try {
            await room.localParticipant.setCameraEnabled(true);
          } catch {
            setCamOn(false);
          }
        }
        if (cancelled) return;
        setStatus("connected");
        sync();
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
      void room.disconnect().catch(() => undefined);
      roomRef.current = null;
    };
    // Reconnect only when the target room actually changes (tokenRequest is
    // a fresh object every render; keying on the id strings keeps this stable).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenRequest.conversation_id, tokenRequest.channel_id]);

  const toggleMic = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const next = !micOn;
    setMicOn(next);
    void room.localParticipant.setMicrophoneEnabled(next).catch(() => setMicOn(!next));
  }, [micOn]);

  const toggleCam = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const next = !camOn;
    setCamOn(next);
    void room.localParticipant.setCameraEnabled(next).catch(() => setCamOn(!next));
  }, [camOn]);

  const toggleScreen = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    const next = !sharing;
    setSharing(next);
    void room.localParticipant.setScreenShareEnabled(next).catch(() => setSharing(!next));
  }, [sharing]);

  const leave = useCallback(() => {
    intentionalLeaveRef.current = true;
    void roomRef.current?.disconnect().catch(() => undefined);
  }, []);

  const hasRemote = participants.some((p) => !p.isLocal);

  return {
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
  };
}
