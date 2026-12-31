import { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/integrations/supabase/client";
import { onMariaDbRealtimeReconnect } from "@/integrations/supabase/api-realtime";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { useAuth } from "@/hooks/useAuth";
import { useUserRole } from "@/hooks/useUserRole";
import { hasPerm, permBits, PERMISSIONS } from "@/lib/chat/permissions";
import { usePresence, type CallSignal } from "@/hooks/usePresence";
import { useCall } from "./calls/CallProvider";
import { getCallHistory, type CallHistoryEntry } from "@/lib/calls/callApi";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { toast } from "@/hooks/use-toast";
import { VoiceMessagePlayer } from "@/components/chat/messages/VoiceMessagePlayer";
import { MessageMusicPlayer } from "@/components/chat/messages/MessageMusicPlayer";
import { MessageMarkdown } from "@/components/chat/messages/MessageMarkdown";
import { AutoResizeTextarea } from "./composer/AutoResizeTextarea";
import { ChatComposer } from "./composer/ChatComposer";
import { ChatHeader } from "./ChatHeader";
import { MediaLightboxes } from "./MediaLightboxes";
import { MobileActionSheet } from "./MobileActionSheet";
import {
  Check, CheckCheck, Clock, MoreHorizontal, X,
  Smile, ArrowDown, Reply, MessageSquare,
  Forward, Crown, Star, Phone, PhoneOff, Video, Volume2,
  PhoneIncoming, PhoneOutgoing, PhoneMissed,
} from "lucide-react";
import { signMessageMedia, encodeFile, decodeFile, encodeMusic, decodeMusic, encodeSticker, decodeSticker, collectMediaUrls, prefetchChatUrls, firstSavableMedia, copyImageToClipboard, type SavableMedia } from "@/lib/media/mediaUrl";
import { buildAudioBody, parseAudioBody } from "@/lib/media/voiceMessage";
import { compressImageForUpload, preCompressImage } from "@/lib/media/imageCompress";
import { getCachedMessages, setCachedMessages } from "@/lib/chat/chatCache";
import { MessageListSkeleton } from "@/components/Skeletons";
import { parseServerDate, serverDateMs } from "@/lib/chat/dates";
import { exceedsChatUploadSize, chatUploadLimitLabel, type ChatUploadBucket } from "@/lib/media/uploadLimits";
import { MessageFileCard } from "@/components/chat/messages/MessageFileCard";
import { MessageLinkPreviews } from "@/components/chat/messages/LinkPreviewCard";
import { ChatImage } from "@/components/chat/media/ChatImage";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";
import { ChatVideo } from "@/components/chat/media/ChatVideo";
import { Paperclip } from "lucide-react";
import { UserProfileDialog } from "@/components/profile/UserProfileDialog";
import { markAnnouncementsRead } from "@/lib/chat/announcements";
import { type ServerSticker } from "@/lib/chat/servers";
import { useExpressions } from "@/lib/chat/expressionsStore";
import { EmojiImage } from "@/components/chat/messages/EmojiImage";
import { isSingleEmoji } from "@/lib/chat/twemoji";
import { SmilePlus } from "lucide-react";
import { messageMentionsMe } from "@/lib/chat/mentions";
import { isGifOnlyMessage, resolveGifCopyUrl } from "@/lib/chat/linkPreviews";
import { LazyFullEmojiPicker as EmojiPickerPanel } from "@/components/chat/composer/LazyFullEmojiPicker";
import type { MentionCandidate } from "@/components/chat/composer/MentionAutocomplete";
import type { GifItem } from "@/lib/media/giphy";
import {
  getFavoriteGifs, hydrateGifFavorites, subscribeGifFavorites,
  toggleFavoriteGif, gifItemFromChatUrl, isGifUrl,
} from "@/lib/media/gifFavorites";
import { PollCard, PollResultCard } from "@/components/chat/PollCard";
import { GroupSettingsDialog } from "@/components/chat/dialogs/GroupSettingsDialog";
import { handleMessageRealtimePayload, handleReactionRealtimePayload } from "./messages/messageRealtime";
import { fetchConversationMessages } from "./messages/messageFetch";
import { reconcileLiveMessage as reconcileLiveMessageState } from "./messages/reconcileMessage";
import { MessageActionMenu, type MessageActionMenuState } from "./messages/MessageActionMenu";
import { downloadMediaFile } from "@/lib/media/downloadMedia";
import { ForwardMessageDialog } from "./dialogs/ForwardMessageDialog";
import { ReportMessageDialog } from "./dialogs/ReportMessageDialog";
import { CreateThreadDialog } from "./dialogs/CreateThreadDialog";
import { getCachedBundle, loadServerBundle, subscribeServer } from "@/lib/chat/serverCache";
import { buildServerMemberRoleInfo, type ServerMemberRoleInfo } from "@/lib/chat/serverRoleInfo";
import { ServerTagPill } from "@/components/chat/ServerTagPill";

const EXPIRED_ATTACHMENT_IMG = "/expired-attachment.png";

function preloadOneMedia(raw: string, timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      let url = raw;
      let kind: "image" | "video" | "audio" | "skip" = "image";
      if (raw.startsWith("video:")) {
        kind = "video";
        url = raw.slice(6);
      } else if (raw.startsWith("audio:")) {
        kind = "audio";
        url = raw.slice(6).replace(/:\d+$/, "");
      } else {
        const fileMeta = decodeFile(raw);
        const musicMeta = fileMeta ? null : decodeMusic(raw);
        if (fileMeta) {
          kind = "audio";
          url = fileMeta.url;
        } else if (musicMeta) {
          kind = "audio";
          url = musicMeta.url;
        } else if (raw.startsWith("expired:")) {
          resolve(true);
          return;
        }
      }
      if (!url || url.startsWith("blob:") || url.startsWith("data:")) {
        resolve(true);
        return;
      }
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      if (kind === "image") {
        const img = new Image();
        img.onload = () => {
          img.decode().then(() => finish(true)).catch(() => finish(true));
        };
        img.onerror = () => finish(false);
        img.src = url;
      } else if (kind === "video") {
        const video = document.createElement("video");
        video.preload = "auto";
        video.onloadeddata = () => finish(true);
        video.onerror = () => finish(false);
        video.src = url;
      } else if (kind === "audio") {
        const audio = new Audio();
        audio.preload = "auto";
        audio.onloadedmetadata = () => finish(true);
        audio.onerror = () => finish(false);
        audio.src = url;
      } else {
        finish(true);
      }
    } catch {
      resolve(false);
    }
  });
}

function preloadChatMedia(imageUrlJson: string | null, timeoutMs = 2500): Promise<boolean> {
  if (!imageUrlJson) return Promise.resolve(true);
  let urls: string[] = [];
  try {
    const parsed = JSON.parse(imageUrlJson);
    urls = Array.isArray(parsed) ? parsed : [String(parsed)];
  } catch {
    return Promise.resolve(true);
  }
  return Promise.all(urls.map((url) => preloadOneMedia(String(url), timeoutMs)))
    .then((results) => results.every(Boolean));
}
export type { Message, Reaction, Profile } from "./messages/types";
import type { Message, Reaction, Profile } from "./messages/types";
import type { MediaPreview } from "./composer/attachments";
import { classifyFile, pastedFileWithName } from "./composer/attachments";

interface ChatViewProps {
  conversationId?: string | null;
  onBack?: () => void;
  onOpenServerNav?: () => void;
  isMobile?: boolean;
  channel?: "dm" | "global" | "announcements";
  isActive?: boolean;
}

type CallTimelineMessage = Message & { call_entry?: CallHistoryEntry };

function formatCallDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

// Centered call-log row rendered inside the message timeline — missed,
// declined, cancelled and completed calls are visually distinct from chat.
function CallHistoryRow({ entry }: { entry: CallHistoryEntry }) {
  const kind = entry.video ? "video" : "voice";
  const missed = entry.outcome === "missed";
  const declined = entry.outcome === "declined";
  const cancelled = entry.outcome === "cancelled";
  const duration = entry.duration_seconds > 0 ? ` · ${formatCallDuration(entry.duration_seconds)}` : "";
  let label: string;
  let icon: typeof Phone;
  let tone = "text-muted-foreground";
  if (missed) {
    label = `Missed ${kind} call`;
    icon = PhoneMissed;
    tone = "text-red-500";
  } else if (declined) {
    label = `Declined ${kind} call`;
    icon = PhoneIncoming;
  } else if (cancelled) {
    label = `Cancelled ${kind} call`;
    icon = PhoneOutgoing;
  } else {
    label = `${kind === "video" ? "Video" : "Voice"} call${duration}`;
    icon = entry.video ? Video : Phone;
  }
  const Icon = icon;
  return (
    <div className="flex justify-center px-4 py-1">
      <div className={`flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-3 py-1 text-xs ${tone}`}>
        <Icon className="h-3.5 w-3.5" />
        <span>{label}</span>
      </div>
    </div>
  );
}

const SPAM_WINDOW_MS = 10_000;
const SPAM_MAX_MESSAGES = 8;
const MAX_ATTACHMENTS_PER_MESSAGE = 10;

export function ChatView({ conversationId: conversationIdProp, onBack, onOpenServerNav, isMobile = false, channel = "dm", isActive = true }: ChatViewProps) {
  const { user } = useAuth();
  const ownSenderProfile = useMemo(() => {
    if (!user) return undefined;
    const username = user.username || user.user_metadata?.username || user.email.split("@")[0] || "You";
    return {
      username,
      display_name: user.display_name || user.user_metadata?.display_name || username,
      avatar_url: user.avatar_url || null,
    };
  }, [user]);
  const { isAdmin, isSuperAdmin } = useUserRole();
  const { isBlocked, blockedIds } = useBlockedUsers();
  const [revealedBlocked, setRevealedBlocked] = useState<Set<string>>(new Set());
  const unlimitedChars = isAdmin || isSuperAdmin;
  const MAX_MESSAGE_CHARS = 2000;
  const isDM = channel === "dm";
  const isAnnouncements = channel === "announcements";
  const isGlobal = channel === "global";
  const messagesTable: "messages" | "global_messages" | "announcement_messages" =
    isDM ? "messages" : isAnnouncements ? "announcement_messages" : "global_messages";
  const conversationId = isDM ? (conversationIdProp ?? null) : channel;
  const [isGroupConv, setIsGroupConv] = useState(false);
  const [groupInfo, setGroupInfo] = useState<{ name: string | null; my_role: "owner" | "admin" | "member" | null }>({ name: null, my_role: null });
  const [groupMembers, setGroupMembers] = useState<Profile[]>([]);
  const [groupSettingsOpen, setGroupSettingsOpen] = useState(false);
  const [channelInfo, setChannelInfo] = useState<{ name: string; topic: string | null; rate_limit_per_user?: number; is_announcement?: boolean; kind?: string; voice_occupants?: string[] } | null>(null);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [serverMemberInfo, setServerMemberInfo] = useState<Record<string, ServerMemberRoleInfo>>({});
  useEffect(() => {
    if (!activeServerId) {
      setServerMemberInfo({});
      setMyChannelBits(null);
      setMyRoleIds([]);
      setMentionRolesList([]);
      setMentionChannelsMap({});
      return;
    }
    let cancelled = false;
    const apply = () => {
      const bundle = getCachedBundle(activeServerId);
      if (bundle && !cancelled) {
        setServerMemberInfo(buildServerMemberRoleInfo(bundle.detail));
        const me = bundle.detail.members.find((m) => m.user_id === user?.id);
        setMyTimeoutUntil(me?.timeout_until ?? null);
        const myChannel = bundle.channels?.find((c) => c.id === conversationIdProp)
          || bundle.threads?.find((t) => t.id === conversationIdProp);
        setMyChannelBits(myChannel?.permissions ?? null);
        setMyRoleIds(bundle.detail.my_role_ids || []);
        setMentionRolesList((bundle.detail.roles || []).filter((r) => !r.is_everyone));
        setMentionChannelsMap(Object.fromEntries((bundle.channels || []).map((c) => [c.id, c.name])));
      }
    };
    const reload = (force = false) => {
      loadServerBundle(activeServerId, force).then(apply).catch(() => {
      });
    };
    apply();
    const unsubscribe = subscribeServer(activeServerId, apply);
    reload();
    const ch = supabase
      .channel(`chat-server-roles:${activeServerId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "server_members", filter: `server_id=eq.${activeServerId}` }, () => reload(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "server_member_roles", filter: `server_id=eq.${activeServerId}` }, () => reload(true))
      .on("postgres_changes", { event: "*", schema: "public", table: "server_roles", filter: `server_id=eq.${activeServerId}` }, () => reload(true))
      .subscribe();
    return () => {
      cancelled = true;
      unsubscribe();
      supabase.removeChannel(ch);
    };
  }, [activeServerId]);
  const globalEmojiMap = useExpressions((s) => s.emojiMap);
  const ensureExpressions = useExpressions((s) => s.ensureLoaded);
  useEffect(() => {
    if (user?.id) void ensureExpressions(user.id);
  }, [user?.id, ensureExpressions]);
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);
  const showReceipts = isDM && !isGroupConv && !activeServerId;
  const supportsPinning = isDM || isAnnouncements;
  const canPost = isAnnouncements ? (isAdmin || isSuperAdmin) : true;
  const channelTitle = isGlobal ? "Global Chat" : isAnnouncements ? "Announcements" : null;

  useEffect(() => {
    if (!isActive || !user?.id) return;
    let cancelled = false;
    if (isAnnouncements) {
      void markAnnouncementsRead(user.id)
        .then(() => {
          if (!cancelled) window.dispatchEvent(new CustomEvent("announcements-read"));
        })
        .catch((error) => console.error("Error marking announcements as read:", error));
    } else if (isGlobal) {
      void supabase.rpc("mark_global_mentions_read" as any).then(() => {
        if (!cancelled) window.dispatchEvent(new CustomEvent("global-mentions-read"));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [isAnnouncements, isGlobal, isActive, user?.id]);

  useEffect(() => {
    if (!user?.id) {
      setMyUsername(null);
      return;
    }
    setMyUsername(ownSenderProfile?.username || null);
  }, [user?.id, ownSenderProfile?.username]);

  useEffect(() => {
    if (!user?.id) {
      setNotifPrefs(null);
      return;
    }
    let cancelled = false;
    void supabase
      .from("notification_preferences")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setNotifPrefs((data as Record<string, unknown> | null) ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Voice/video calls: state lives in CallProvider (app-level) so the call
  // survives navigation — this view only signals + starts/joins.
  const { activeCall, setMinimized, startConversationCall, joinVoice, handleSignal, refreshCallState } = useCall();
  const activeCallRef = useRef(activeCall);
  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);
  const handleCallSignal = useCallback(
    (signal: CallSignal) => {
      if (conversationIdProp) handleSignal(conversationIdProp, signal);
    },
    [conversationIdProp, handleSignal],
  );

  const presenceId = isDM ? (conversationIdProp ?? null) : isGlobal ? "global" : null;
  const { typingUsers, setTyping, broadcastCallSignal } = usePresence(presenceId, {
    onCallSignal: handleCallSignal,
  });

  const startCall = (video: boolean) => {
    if (!conversationIdProp || activeCallRef.current) return;
    broadcastCallSignal({ kind: "incoming", video });
    startConversationCall({
      conversationId: conversationIdProp,
      video,
      title: otherUser?.display_name || otherUser?.username || "Someone",
      avatarUrl: otherUser?.avatar_url || undefined,
    });
  };
  const isVoiceChannel = channelInfo?.kind === "voice";
  const voiceAutoJoinedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isActive || !isVoiceChannel || !conversationIdProp) return;
    if (activeCallRef.current || voiceAutoJoinedRef.current === conversationIdProp) return;
    voiceAutoJoinedRef.current = conversationIdProp;
    joinVoice(conversationIdProp, channelInfo?.name || "Voice channel");
  }, [isActive, isVoiceChannel, conversationIdProp, joinVoice, channelInfo?.name]);
  // Full call view only while viewing the call's own conversation/channel;
  // navigating away collapses to the floating minimized call card. Voice
  // channel calls are minimized when you're not in the voice channel so the
  // overlay doesn't follow you into DMs/other chats.
  useEffect(() => {
    if (!activeCall || !conversationIdProp) return;
    const mine =
      activeCall.conversationId === conversationIdProp || activeCall.channelId === conversationIdProp;
    if (mine) {
      // Don't force the call full-screen just because this chat is open. A call
      // resumed while opening this chat (refreshCallState) opens minimized so the
      // messages stay visible; only collapse when navigating away.
      if (!isActive) setMinimized(true);
    } else if (activeCall.channelId) {
      // Voice channel call but viewing a different conversation — minimize it
      // so the Discord-style overlay doesn't appear on top of DMs etc.
      setMinimized(true);
    }
  }, [isActive, activeCall, conversationIdProp, setMinimized]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState("");
  const [otherUser, setOtherUser] = useState<Profile | null>(null);
  const [convMessageRequest, setConvMessageRequest] = useState<{ pending: boolean; createdBy: string | null }>({
    pending: false,
    createdBy: null,
  });
  const [currentServerTag, setCurrentServerTag] = useState<{ name: string | null; badge: string | null; color: string | null }>({
    name: null,
    badge: null,
    color: null,
  });
  const [myTimeoutUntil, setMyTimeoutUntil] = useState<string | null>(null);
  const [myChannelBits, setMyChannelBits] = useState<string | null>(null);
  const [myRoleIds, setMyRoleIds] = useState<string[]>([]);
  const [mentionRolesList, setMentionRolesList] = useState<Array<{ id: string; name: string; color: string | null; mentionable: boolean }>>([]);
  const [mentionChannelsMap, setMentionChannelsMap] = useState<Record<string, string>>({});
  const [threadCreateMessage, setThreadCreateMessage] = useState<Message | null>(null);
  const isServerChannel = !!activeServerId;
  const channelBits = permBits(myChannelBits);
  const canSendInChannel = !isServerChannel || myChannelBits == null || hasPerm(channelBits, PERMISSIONS.SEND_MESSAGES);
  const canManageMessagesInChannel = isServerChannel && myChannelBits != null && hasPerm(channelBits, PERMISSIONS.MANAGE_MESSAGES);
  const canMentionEveryoneInChannel = isServerChannel
    ? myChannelBits != null && hasPerm(channelBits, PERMISSIONS.MENTION_EVERYONE)
    : isAdmin || isSuperAdmin;
  const mentionRoleMap = useMemo(() => {
    const map: Record<string, { name: string; color: string | null }> = {};
    for (const r of mentionRolesList) map[r.id] = { name: r.name, color: r.color };
    return map;
  }, [mentionRolesList]);
  const mentionChannelList = useMemo(
    () => Object.entries(mentionChannelsMap).map(([id, name]) => ({ id, name })),
    [mentionChannelsMap],
  );
  const handleChannelMentionClick = useCallback((channelId: string) => {
    window.dispatchEvent(new CustomEvent("veyra:open-channel", { detail: { channelId } }));
  }, []);
  const isMessageRequest = isDM && !isGroupConv && convMessageRequest.pending;
  const requestAwaitingMe =
    isMessageRequest && !!user && convMessageRequest.createdBy !== user.id;
  const timedOutActive = !!myTimeoutUntil && new Date(myTimeoutUntil).getTime() > Date.now();
  const slowmoLimit = channelInfo?.rate_limit_per_user ?? 0;
  const lastOwnMessageAt = useMemo(() => {
    if (!user?.id || slowmoLimit <= 0) return null;
    let latest = 0;
    for (const m of messages) {
      if (m.sender_id === user.id && !m._status) {
        const t = new Date(m.created_at).getTime();
        if (Number.isFinite(t) && t > latest) latest = t;
      }
    }
    return latest || null;
  }, [messages, user?.id, slowmoLimit]);
  const slowmodeRemaining = slowmoLimit > 0 && lastOwnMessageAt && !hasPerm(channelBits, PERMISSIONS.MANAGE_MESSAGES)
    ? Math.max(0, Math.ceil((lastOwnMessageAt + slowmoLimit * 1000 - Date.now()) / 1000))
    : 0;
  const slowmoActive = slowmodeRemaining > 0;
  const canPostChat = canPost && !requestAwaitingMe && !timedOutActive && canSendInChannel && !slowmoActive;
  const [, setNowTick] = useState(0);
  useEffect(() => {
    if (!timedOutActive || !myTimeoutUntil) return;
    const remaining = new Date(myTimeoutUntil).getTime() - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setNowTick(Date.now()), Math.min(remaining + 50, 2147483647));
    return () => window.clearTimeout(timer);
  }, [timedOutActive, myTimeoutUntil]);
  useEffect(() => {
    if (!slowmoActive) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [slowmoActive]);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const onStatus = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (!d) return;
      setOtherUser((p) =>
        p && p.id === d.userId
          ? {
              ...p,
              custom_status_text: d.custom_status_text,
              custom_status_emoji: d.custom_status_emoji,
              custom_status_expires_at: d.custom_status_expires_at,
            }
          : p,
      );
    };
    window.addEventListener("custom-status-updated", onStatus);
    return () => window.removeEventListener("custom-status-updated", onStatus);
  }, []);

  const [loading, setLoading] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [showQuickPresets, setShowQuickPresets] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [deleteMessageId, setDeleteMessageId] = useState<string | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaPreviews, setMediaPreviews] = useState<MediaPreview[]>([]);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  const [favoriteGifIds, setFavoriteGifIds] = useState<Set<string>>(
    () => new Set(getFavoriteGifs().map((gif) => gif.id)),
  );
  useEffect(
    () =>
      subscribeGifFavorites(() =>
        setFavoriteGifIds(new Set(getFavoriteGifs().map((gif) => gif.id))),
      ),
    [],
  );
  useEffect(() => { void hydrateGifFavorites(); }, []);
  useEffect(() => {
    if (!user?.id) { setMuted(false); return; }
    if (isGlobal) {
      supabase.from("profiles").select("global_muted").eq("id", user.id).maybeSingle()
        .then(({ data }) => setMuted(!!data?.global_muted));
    } else if (isDM && conversationIdProp) {
      supabase.from("conversation_members").select("muted").eq("conversation_id", conversationIdProp).eq("user_id", user.id).maybeSingle()
        .then(({ data }) => setMuted(!!data?.muted));
    } else {
      setMuted(false);
    }
  }, [user?.id, isGlobal, isDM, conversationIdProp]);

  const toggleMute = async () => {
    if (!user?.id || isAnnouncements) return;
    const next = !muted;
    setMuted(next);
    const { error } = isGlobal
      ? await supabase.from("profiles").update({ global_muted: next }).eq("id", user.id)
      : await supabase.from("conversation_members").update({ muted: next }).eq("conversation_id", conversationIdProp!).eq("user_id", user.id);
    if (error) {
      setMuted(!next);
      toast({ title: "Error", description: error.message, variant: "destructive" });
    }
  };

  const notifyDesktopRef = useRef<(payload: unknown) => void>(() => {});
  notifyDesktopRef.current = (payload: unknown) => {
    const change = payload as { eventType?: string; new?: Message };
    const incoming = change?.new;
    if (change?.eventType !== "INSERT" || !incoming || incoming.sender_id === user?.id) return;
    if (muted) return;
    const notifyChannel = isDM ? "dm" : isGlobal ? "global" : "announcement";
    const mode = notifPrefs
      ? String(notifPrefs[`${notifyChannel}_mode`] || "off")
      : notifyChannel === "global" ? "off" : "every";
    const mentioned = notifyChannel !== "dm" && messageMentionsMe(String(incoming.content || ""), myUsername, myRoleIds);
    if (mode === "off") return;
    if (mode === "mentions" && !mentioned && notifyChannel !== "dm") return;
    if (mode === "digest" && !mentioned) {
      const cooldownMs = Number(notifPrefs?.digest_cooldown_minutes || 15) * 60_000;
      const last = desktopDigestRef.current[notifyChannel] || 0;
      if (Date.now() - last < cooldownMs) return;
      desktopDigestRef.current[notifyChannel] = Date.now();
    }
    const notify = window.veyraDesktop?.showNotification;
    if (!notify) return;
    const senderName = isGlobal
      ? "Global Chat"
      : isAnnouncements
        ? "Announcements"
        : isGroupConv
          ? groupMembers.find((m) => m.id === incoming.sender_id)?.display_name
            || groupMembers.find((m) => m.id === incoming.sender_id)?.username
            || "Group message"
          : otherUser?.display_name || otherUser?.username || "New message";
    const snippet = String(incoming.content || "").replace(/\s+/g, " ").trim().slice(0, 140);
    const body = snippet || (incoming.image_url ? "Sent an attachment" : "New message");
    notify(senderName, body);
  };

  const [videoLightboxUrl, setVideoLightboxUrl] = useState<string | null>(null);
  const [openEmojiPopover, setOpenEmojiPopover] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const fetchMessagesRef = useRef<((loadMore?: boolean) => Promise<void>) | null>(null);
  const conversationEpochRef = useRef(0);
  const activeConversationRef = useRef<string | null>(conversationId);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [isTabVisible, setIsTabVisible] = useState(!document.hidden);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [lightboxImages, setLightboxImages] = useState<string[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  const [pollByMsgId, setPollByMsgId] = useState<Record<string, string>>({});
  const [resultPollByMsgId, setResultPollByMsgId] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    const load = async () => {
      let q = (supabase as any).from("polls").select("id, message_id, result_message_id, channel, conversation_id");
      if (isDM) q = q.eq("channel", "dm").eq("conversation_id", conversationIdProp);
      else if (isAnnouncements) q = q.eq("channel", "announcement");
      else q = q.eq("channel", "global");
      const { data } = await q;
      if (cancelled || !data) return;
      const a: Record<string, string> = {};
      const b: Record<string, string> = {};
      for (const p of data as any[]) {
        if (p.message_id) a[p.message_id] = p.id;
        if (p.result_message_id) b[p.result_message_id] = p.id;
      }
      setPollByMsgId(a);
      setResultPollByMsgId(b);
    };
    load();
    const ch = supabase
      .channel(`polls-index:${channel}:${conversationIdProp || "all"}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "polls",
        ...(isDM && conversationIdProp ? { filter: `conversation_id=eq.${conversationIdProp}` } : {}),
      }, load)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(ch);
    };
  }, [isActive, isDM, isAnnouncements, channel, conversationIdProp]);

  const renderMessageBody = (msg: { id: string; content: string | null; sender_id?: string | null }, suffix?: React.ReactNode) => {
    if (!msg.content) return null;
    const pollMarker = msg.content.match(/^\[\[poll:([0-9a-f-]{36})\]\]\s*$/i);
    if (pollMarker) return <PollCard pollId={pollMarker[1]} />;
    if (pollByMsgId[msg.id]) return <PollCard pollId={pollByMsgId[msg.id]} />;
    if (resultPollByMsgId[msg.id]) return <PollResultCard pollId={resultPollByMsgId[msg.id]} onJump={(id) => scrollToMessage(id)} />;
    const trimmedContent = msg.content.trim();
    const customShortcode = trimmedContent.match(/^:([a-z0-9_]{2,32}):$/);
    const isJumboEmoji =
      isSingleEmoji(trimmedContent) ||
      (!!customShortcode && !!globalEmojiMap[customShortcode[1]]);
    return (
      <MessageMarkdown
        content={msg.content}
        isOwn={false}
        myUsername={myUsername}
        customEmojis={Object.keys(globalEmojiMap).length ? globalEmojiMap : undefined}
        mentionRoles={mentionRoleMap}
        mentionChannels={mentionChannelsMap}
        myRoleIds={myRoleIds}
        onChannelClick={handleChannelMentionClick}
        className={
          isJumboEmoji
            ? "text-5xl leading-none whitespace-pre-wrap break-words"
            : "text-[15px] sm:text-base leading-[1.375] whitespace-pre-wrap break-words"
        }
        suffix={suffix}
      />
    );
  };
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const [mobileActionMessage, setMobileActionMessage] = useState<Message | null>(null);
  const [actionMenu, setActionMenu] = useState<MessageActionMenuState | null>(null);
  const [forwardMessage, setForwardMessage] = useState<Message | null>(null);
  const [reportMessage, setReportMessage] = useState<Message | null>(null);
  const [myUsername, setMyUsername] = useState<string | null>(null);
  const [notifPrefs, setNotifPrefs] = useState<Record<string, unknown> | null>(null);
  const desktopDigestRef = useRef<Record<string, number>>({});
  const [dmMembers, setDmMembers] = useState<MentionCandidate[]>([]);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFiredRef = useRef(false);
  const dragCounterRef = useRef(0);

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialLoad = useRef(true);
  const messagesRef = useRef<Message[]>([]);
  const initialScrollSettledRef = useRef(false);
  const wasActiveRef = useRef(isActive);
  const userScrolledRef = useRef(false);
  const stickToBottomRef = useRef(true);
  const pendingOutgoingMessagesRef = useRef(new Map<string, {
    content: string;
    reply_to_id: string | null;
    image_url: string | null;
    created_at: number;
  }>());
  const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const realtimeRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const receiptRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const receiptWriteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeStateRef = useRef<{ messageId: string; startX: number; active: boolean } | null>(null);
  const sendTimestampsRef = useRef<number[]>([]);
  const [showSpamWarning, setShowSpamWarning] = useState(false);

  const scrollToMessage = useCallback((messageId: string) => {
    const element = messageRefs.current.get(messageId);
    if (element) {
      element.scrollIntoView({ behavior: "smooth", block: "center" });
      element.classList.add("bg-primary/10");
      setTimeout(() => {
        element.classList.remove("bg-primary/10");
      }, 2000);
    }
  }, []);

  const fetchPinnedMessages = useCallback(async () => {
    if (!supportsPinning) return;
    if (isDM && !conversationIdProp) return;
    const targetConversation = activeConversationRef.current;

    let q: any = (supabase as any)
      .from(messagesTable)
      .select("*")
      .eq("is_pinned", true)
      .order("pinned_at", { ascending: false });
    if (isDM) q = q.eq("conversation_id", conversationIdProp);
    const { data, error } = await q;

    if (error) {
      console.error("Error fetching pinned messages:", error);
      return;
    }

    const senderIds = [...new Set((data || []).map((m: any) => m.sender_id).filter((id: string | null) => id && id !== user?.id))] as string[];
    const { data: profiles } = senderIds.length > 0
      ? await supabase.from("profiles").select("id, username, display_name, avatar_url").in("id", senderIds)
      : { data: [] };
    const profilesMap = new Map((profiles || []).map((p) => [p.id, p]));

    const pinnedWithSenders = (data || []).map((msg: any) => ({
      ...msg,
      sender: msg.sender_id === user?.id ? ownSenderProfile : msg.sender_id ? profilesMap.get(msg.sender_id) : undefined,
    }));

    if (activeConversationRef.current !== targetConversation) return;
    setPinnedMessages(pinnedWithSenders as Message[]);
  }, [conversationIdProp, isDM, supportsPinning, messagesTable, user?.id, ownSenderProfile]);

  const togglePin = async (message: Message) => {
    if (!supportsPinning) return;
    if (activeServerId && !canManageMessagesInChannel) {
      toast({ title: "You need Manage Messages to pin messages.", variant: "destructive" });
      return;
    }
    const newPinned = !message.is_pinned;
    const { error } = activeServerId
      ? await (supabase as any).rpc("set_message_pinned", { _message_id: message.id, _pinned: newPinned })
      : await (supabase as any)
          .from(messagesTable)
          .update({
            is_pinned: newPinned,
            pinned_at: newPinned ? new Date().toISOString() : null,
            pinned_by: newPinned ? user?.id : null,
          })
          .eq("id", message.id);

    if (error) {
      console.error("Error toggling pin:", error);
      toast({ title: "Error", description: "Failed to update pin status", variant: "destructive" });
      return;
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === message.id
          ? { ...m, is_pinned: newPinned, pinned_at: newPinned ? new Date().toISOString() : null }
          : m
      )
    );
    fetchPinnedMessages();
    toast({ title: newPinned ? "Message pinned" : "Message unpinned" });
  };

  const handleVoiceRecordingComplete = useCallback(async (blob: Blob, duration: number, waveform?: number[]) => {
    if (!user || !conversationId) return;
    if (!canPost) return;
    if (exceedsChatUploadSize(blob, "chat-voice")) {
      toast({
        title: "Voice message is too large",
        description: `Maximum file size is ${chatUploadLimitLabel("chat-voice")}.`,
        variant: "destructive",
      });
      return;
    }

    const tempId = crypto.randomUUID();
    const stillActive = activeConversationRef.current === conversationId;
    const localBlobUrl = URL.createObjectURL(blob);
    const roundedDuration = Math.round(duration);
    const localJson = JSON.stringify([`audio:${buildAudioBody(localBlobUrl, roundedDuration, waveform)}`]);

    const optimisticMessage: Message = {
      id: tempId,
      content: "",
      sender_id: user.id,
      created_at: new Date().toISOString(),
      read_at: null,
      edited_at: null,
      image_url: localJson,
      reply_to_id: null,
      reactions: [],
      sender: ownSenderProfile,
      _status: "sending",
    };
    if (stillActive) {
      stickToBottomRef.current = true;
      setMessages((prev) => [...prev, optimisticMessage]);
      const viewport = scrollAreaRef.current?.querySelector("[data-radix-scroll-area-viewport]") as HTMLElement | null;
      if (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 250) {
        viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
      }
    }

    const removeOptimistic = () => {
      pendingOutgoingMessagesRef.current.delete(tempId);
      setMessages((prev) => prev.filter((message) => message.id !== tempId));
      URL.revokeObjectURL(localBlobUrl);
    };

    try {
      const extension = blob.type.includes('webm') ? 'webm' : 'm4a';
      const folder = isDM ? conversationIdProp : channel;
      const fileName = `${user.id}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;

      const publicUrl = await uploadChatMedia("chat-voice", fileName, blob);
      const remoteJson = JSON.stringify([`audio:${buildAudioBody(publicUrl, roundedDuration, waveform)}`]);
      const signedJson = await signMessageMedia(remoteJson).catch(() => remoteJson);

      const insertPayload: any = {
        sender_id: user.id,
        content: "",
        image_url: remoteJson,
      };
      if (isDM) insertPayload.conversation_id = conversationIdProp;

      if (stillActive) {
        pendingOutgoingMessagesRef.current.set(tempId, {
          content: "",
          reply_to_id: null,
          image_url: remoteJson,
          created_at: Date.now(),
        });
      }
      const { data, error } = await (supabase as any)
        .from(messagesTable)
        .insert(insertPayload)
        .select()
        .single();

      if (error) {
        console.error("Error sending voice message:", error);
        toast({ title: "Error sending voice message", description: error.message, variant: "destructive" });
        removeOptimistic();
      } else {
        pendingOutgoingMessagesRef.current.delete(tempId);
        setMessages((prev) => {
          let index = prev.findIndex((message) => message.id === tempId);
          if (index < 0) {
            index = prev.findIndex((message) => message.sender_id === user.id && message.image_url === localJson);
          }
          if (index < 0) return prev;
          const next = prev.slice();
          const finalImageUrl = signedJson ?? data.image_url;
          next[index] = {
            ...prev[index],
            ...data,
            image_url: localJson ?? finalImageUrl,
            reactions: prev[index].reactions || [],
            _status: "sent",
          };
          return next;
        });
        const finalImageUrl = signedJson ?? data.image_url;
        if (localJson && finalImageUrl && finalImageUrl !== localJson) {
          void preloadChatMedia(finalImageUrl, 30000).then(() => {
            setMessages((prev) => prev.map((message) =>
              message.id === data.id || message.image_url === localJson
                ? { ...message, image_url: finalImageUrl } : message));
            setTimeout(() => URL.revokeObjectURL(localBlobUrl), 500);
          });
        } else {
          URL.revokeObjectURL(localBlobUrl);
        }
      }
    } catch (error: any) {
      toast({ title: "Error sending voice message", description: error.message, variant: "destructive" });
      removeOptimistic();
    }
  }, [user, conversationId, conversationIdProp, isDM, channel, messagesTable, canPost, ownSenderProfile]);

  const voiceRecorder = useVoiceRecorder({
    onRecordingComplete: handleVoiceRecordingComplete,
    onError: (error) => {
      toast({ title: "Recording Error", description: error.message, variant: "destructive" });
    },
    onPermissionNeeded: () => {
      toast({ title: "Microphone Access", description: "Please allow microphone access when prompted by your browser." });
    },
  });

  const fetchReactions = useCallback(async (messageIds: string[]) => {
    if (messageIds.length === 0) return {};
    const { data } = await supabase
      .from("message_reactions")
      .select("*")
      .in("message_id", messageIds);
    const reactionsMap: { [messageId: string]: Reaction[] } = {};
    (data || []).forEach((r) => {
      if (!reactionsMap[r.message_id]) {
        reactionsMap[r.message_id] = [];
      }
      reactionsMap[r.message_id].push(r);
    });
    return reactionsMap;
  }, []);

  const refreshReceiptStatuses = useCallback(async () => {
    if (!showReceipts || messagesTable !== 'messages') return;
    const messageIds = messagesRef.current
      .filter((message) => message.sender_id === user?.id && !message.read_at)
      .map((message) => message.id);
    if (!messageIds.length) return;
    const { data } = await supabase
      .from('messages')
      .select('id, read_at, delivered_at')
      .in('id', messageIds);
    if (!data) return;
    const receipts = new Map(data.map((message: any) => [message.id, message]));
    setMessages((previous) => {
      let changed = false;
      const next = previous.map((message) => {
        const receipt = receipts.get(message.id) as { read_at: string | null; delivered_at: string | null } | undefined;
        if (!receipt) return message;
        if (receipt.read_at === message.read_at && receipt.delivered_at === message.delivered_at) return message;
        changed = true;
        return {
          ...message,
          read_at: receipt.read_at,
          delivered_at: receipt.delivered_at,
          _status: receipt.read_at ? 'read' : receipt.delivered_at ? 'delivered' : 'sent',
        };
      });
      return changed ? next : previous;
    });
  }, [messagesTable, showReceipts, user?.id]);

  const reconcileLiveMessage = useCallback((incoming: Message, matchImageUrl = incoming.image_url || null) => {
    reconcileLiveMessageState(incoming, matchImageUrl, {
      userId: user?.id,
      activeConversationRef,
      messagesRef,
      pendingOutgoingMessagesRef,
      setMessages,
    });
  }, [user?.id]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    activeConversationRef.current = conversationId;
    conversationEpochRef.current += 1;
  }, [conversationId]);

  useEffect(() => {
    if (conversationId && isActive) {
      fetchMessages();
      if (isDM) fetchOtherUser();
      if (supportsPinning) fetchPinnedMessages();
      // Re-sync authoritative call state so a ring/active call resumes even
      // if this device missed the realtime broadcast.
      if (conversationIdProp) refreshCallState(conversationIdProp);

      const subFilter = isDM
        ? { event: "*" as const, schema: "public", table: messagesTable, filter: `conversation_id=eq.${conversationIdProp}` }
        : { event: "*" as const, schema: "public", table: messagesTable };
      const messageRealtimeDeps = {
        isCurrent: () => activeConversationRef.current === conversationId,
        userId: user?.id,
        ownSenderProfile,
        messagesTable,
        isAnnouncements,
        isActive,
        showReceipts,
        messagesRef,
        setMessages,
        reconcileLiveMessage,
        refreshReceiptStatuses,
        refreshTimerRef: realtimeRefreshTimerRef,
        receiptTimerRef: receiptRefreshTimerRef,
        refetch: () => { void fetchMessagesRef.current?.(); },
        scrollAreaRef,
        scrollToBottom,
        supabase,
      };
      const channel = supabase
        .channel(`${messagesTable}:${conversationId}`)
        .on(
          "postgres_changes",
          subFilter as any,
          (payload) => {
            void handleMessageRealtimePayload(payload, messageRealtimeDeps);
            notifyDesktopRef.current(payload);
          }
        )
        .subscribe();

      const reactionRealtimeDeps = {
        isCurrent: () => activeConversationRef.current === conversationId,
        messagesRef,
        setMessages,
        fetchReactions,
      };
      const reactionsChannel = supabase
        .channel(`reactions:${conversationId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "message_reactions",
            ...(isDM && conversationIdProp ? { filter: `conversation_id=eq.${conversationIdProp}` } : {}),
          },
          (payload) => {
            handleReactionRealtimePayload(payload, reactionRealtimeDeps);
          }
        )
        .subscribe();

      return () => {
        if (realtimeRefreshTimerRef.current) clearTimeout(realtimeRefreshTimerRef.current);
        if (receiptRefreshTimerRef.current) clearTimeout(receiptRefreshTimerRef.current);
        realtimeRefreshTimerRef.current = null;
        receiptRefreshTimerRef.current = null;
        supabase.removeChannel(channel);
        supabase.removeChannel(reactionsChannel);
      };
    }
  }, [conversationId, conversationIdProp, isDM, supportsPinning, messagesTable, showReceipts, user, isActive, ownSenderProfile, reconcileLiveMessage, refreshCallState]);

  useEffect(() => onMariaDbRealtimeReconnect(() => {
    if (!isActive || !conversationId) return;
    void fetchMessagesRef.current?.();
    if (supportsPinning) void fetchPinnedMessages();
  }), [isActive, conversationId, supportsPinning, fetchPinnedMessages]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const viewport = scrollAreaRef.current?.querySelector(
      "[data-radix-scroll-area-viewport]",
    ) as HTMLElement | null;
    if (!viewport) return;
    if (behavior === "smooth") {
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
    } else {
      viewport.scrollTop = viewport.scrollHeight;
    }
  }, []);

  useLayoutEffect(() => {
    const becameActive = isActive && !wasActiveRef.current;
    wasActiveRef.current = isActive;
    if (!isActive) return;
    if ((isInitialLoad.current || becameActive) && messages.length > 0) {
      isInitialLoad.current = false;
      initialScrollSettledRef.current = false;
      userScrolledRef.current = false;
      stickToBottomRef.current = true;

      const viewport = scrollAreaRef.current?.querySelector(
        "[data-radix-scroll-area-viewport]",
      ) as HTMLElement | null;

      const markScrolled = () => {
        userScrolledRef.current = true;
        initialScrollSettledRef.current = true;
      };
      viewport?.addEventListener("wheel", markScrolled, { passive: true });
      viewport?.addEventListener("touchmove", markScrolled, { passive: true });

      scrollToBottom("instant");
      const delays = [50, 150, 350, 700, 1200, 2000];
      const timers = delays.map((d) =>
        setTimeout(() => {
          if (userScrolledRef.current) return;
          scrollToBottom("instant");
        }, d),
      );
      const settleTimer = setTimeout(() => {
        initialScrollSettledRef.current = true;
      }, Math.max(...delays) + 50);

      const mediaEls = viewport
        ? Array.from(viewport.querySelectorAll("img, video"))
        : [];
      const onMediaLoad = () => {
        if (userScrolledRef.current) return;
        scrollToBottom("instant");
      };
      mediaEls.forEach((el) => {
        el.addEventListener("load", onMediaLoad, { once: true });
        el.addEventListener("loadeddata", onMediaLoad, { once: true });
      });

      return () => {
        timers.forEach(clearTimeout);
        clearTimeout(settleTimer);
        viewport?.removeEventListener("wheel", markScrolled);
        viewport?.removeEventListener("touchmove", markScrolled);
        mediaEls.forEach((el) => {
          el.removeEventListener("load", onMediaLoad);
          el.removeEventListener("loadeddata", onMediaLoad);
        });
      };
    }
  }, [isActive, messages.length, scrollToBottom]);

  const lastMessageId = messages.length ? messages[messages.length - 1].id : null;
  useLayoutEffect(() => {
    if (!stickToBottomRef.current || !lastMessageId) return;
    scrollToBottom("instant");
  }, [lastMessageId, scrollToBottom]);

  // Keep the latest message pinned when the mobile keyboard resizes the viewport.
  useEffect(() => {
    if (!isMobile || !window.visualViewport) return;
    const onResize = () => {
      if (stickToBottomRef.current) scrollToBottom("instant");
    };
    window.visualViewport.addEventListener("resize", onResize);
    return () => window.visualViewport?.removeEventListener("resize", onResize);
  }, [isMobile, scrollToBottom]);

  useEffect(() => {
    const viewport = scrollAreaRef.current?.querySelector(
      "[data-radix-scroll-area-viewport]",
    ) as HTMLElement | null;
    const content = viewport?.firstElementChild as HTMLElement | null;
    if (!viewport || !content) return;
    let raf = 0;
    const observer = new ResizeObserver(() => {
      if (!stickToBottomRef.current) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (stickToBottomRef.current) viewport.scrollTop = viewport.scrollHeight;
      });
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    const cached = getCachedMessages<Message>(conversationId);
    setMessages(cached && cached.length > 0 ? cached : []);
    if (cached?.length) {
      const mediaMessages = cached.filter((m) => m.image_url);
      if (mediaMessages.length) {
        void (async () => {
          try {
            await prefetchChatUrls([...new Set(mediaMessages.flatMap((m) => collectMediaUrls(m.image_url)))]);
            const updates = new Map<string, string>();
            await Promise.all(mediaMessages.map(async (m) => {
              const signed = await signMessageMedia(m.image_url).catch(() => null);
              if (signed && signed !== m.image_url) updates.set(m.id, signed);
            }));
            if (updates.size && activeConversationRef.current === conversationId) {
              setMessages((prev) => prev.map((m) => updates.has(m.id) ? { ...m, image_url: updates.get(m.id)! } : m));
            }
          } catch { void 0; }
        })();
      }
    }
    pendingOutgoingMessagesRef.current.clear();
    setOtherUser(null);
    setHasMore(true);
    setReplyingTo(null);
    setEditingMessageId(null);
    setShowQuickPresets(false);
    isInitialLoad.current = true;
    initialScrollSettledRef.current = false;
    userScrolledRef.current = false;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    const presetTimer = setTimeout(() => setShowQuickPresets(true), 1000);
    const settleTimer = setTimeout(() => {
      initialScrollSettledRef.current = true;
    }, 2500);
    return () => {
      clearTimeout(presetTimer);
      clearTimeout(settleTimer);
    };
  }, [conversationId]);

  // Persistent call history for this conversation (DMs and groups). New rows
  // arrive via the call_history realtime broadcast published on call end.
  const [callEntries, setCallEntries] = useState<CallHistoryEntry[]>([]);
  useEffect(() => {
    setCallEntries([]);
    if (!isDM || !conversationIdProp || channelInfo) return;
    let cancelled = false;
    const load = () => {
      void getCallHistory(conversationIdProp)
        .then((calls) => { if (!cancelled) setCallEntries(calls); })
        .catch(() => undefined);
    };
    load();
    const channel = supabase
      .channel(`call-history:${conversationIdProp}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "call_history", filter: `conversation_id=eq.${conversationIdProp}` },
        load,
      )
      .subscribe();
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [isDM, conversationIdProp, channelInfo]);

  useEffect(() => {
    if (!conversationId) return;
    if (messages.length === 0) return;
    const writeForId = conversationId;
    const snapshot = messages;
    const handle = setTimeout(() => {
      if (activeConversationRef.current !== writeForId) return;
      setCachedMessages(writeForId, snapshot);
    }, 400);
    return () => clearTimeout(handle);
  }, [conversationId, messages]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      setIsTabVisible(!document.hidden);
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  useEffect(() => {
    if (!isDM || !conversationIdProp || !user || messages.length === 0) return;
    const incoming = messages.filter((message) => message.sender_id !== user.id);
    const needsRead = isTabVisible && incoming.some((message) => !message.read_at);
    const needsDelivery = incoming.some((message) => !message.delivered_at);
    if ((!needsRead && !needsDelivery) || receiptWriteTimerRef.current) return;

    const conversationToSync = conversationIdProp;
    receiptWriteTimerRef.current = setTimeout(() => {
      receiptWriteTimerRef.current = null;
      if (activeConversationRef.current !== conversationToSync) return;
      const latestIncoming = messagesRef.current.filter((message) => message.sender_id !== user.id);
      const canMarkRead = !document.hidden && latestIncoming.some((message) => !message.read_at);
      const rpc = canMarkRead ? "mark_conversation_read" : "mark_conversation_delivered";
      if (!latestIncoming.some((message) => !message.delivered_at) && !canMarkRead) return;
      void supabase.rpc(rpc, { _conversation_id: conversationToSync }).then(({ error }) => {
        if (error) {
          console.warn(`Could not update conversation receipts (${rpc}):`, error.message);
          return;
        }
        if (rpc === "mark_conversation_read") {
          window.dispatchEvent(new CustomEvent("veyra:conversation-read", {
            detail: { conversationId: conversationToSync },
          }));
        }
      });
    }, 80);
  }, [isDM, conversationIdProp, user, messages, isTabVisible]);

  useEffect(() => () => {
    if (receiptWriteTimerRef.current) clearTimeout(receiptWriteTimerRef.current);
  }, []);

  useEffect(() => {
    if (!isDM || !conversationIdProp || !isGroupConv) return;
    const ch = supabase
      .channel(`group-meta:${conversationIdProp}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "conversation_members",
          filter: `conversation_id=eq.${conversationIdProp}`,
        },
        () => fetchOtherUser(),
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversations",
          filter: `id=eq.${conversationIdProp}`,
        },
        () => fetchOtherUser(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [isDM, conversationIdProp, isGroupConv]);

  const fetchOtherUser = async () => {
    if (!conversationId || !user) return;
    const isCurrent = () => activeConversationRef.current === conversationId;

    const { data: conv } = await supabase
      .from("conversations")
      .select("id, is_group, name, kind, server_id, topic, is_message_request, created_by, rate_limit_per_user, is_announcement, thread_parent_message_id")
      .eq("id", conversationId)
      .maybeSingle();

    const isChannel = conv?.kind === "channel" || !!conv?.server_id;
    const isGroup = !!conv?.is_group || isChannel;

    const serverIdForEmoji = conv?.server_id || null;
    setActiveServerId(serverIdForEmoji);
    if (isCurrent()) {
      setConvMessageRequest({
        pending: !!(conv as any)?.is_message_request,
        createdBy: (conv as any)?.created_by ?? null,
      });
    }
    if (serverIdForEmoji) {
      void useExpressions.getState().loadServerExpressions(serverIdForEmoji);
      void (supabase as any)
        .from("servers")
        .select("tag_name, tag_badge, tag_color")
        .eq("id", serverIdForEmoji)
        .maybeSingle()
        .then(({ data }) => {
          if (isCurrent()) {
            setCurrentServerTag({
              name: (data as any)?.tag_name ?? null,
              badge: (data as any)?.tag_badge ?? null,
              color: (data as any)?.tag_color ?? null,
            });
          }
        });
    } else if (isCurrent()) {
      setCurrentServerTag({ name: null, badge: null, color: null });
    }

    let channelRateLimit = Number((conv as any)?.rate_limit_per_user || 0);
    if ((conv as any)?.kind === "thread" && (conv as any)?.thread_parent_message_id) {
      const { data: parentMsg } = await supabase
        .from("messages")
        .select("conversation_id")
        .eq("id", (conv as any).thread_parent_message_id)
        .maybeSingle();
      if ((parentMsg as any)?.conversation_id) {
        const { data: parentConv } = await supabase
          .from("conversations")
          .select("rate_limit_per_user")
          .eq("id", (parentMsg as any).conversation_id)
          .maybeSingle();
        channelRateLimit = Number((parentConv as any)?.rate_limit_per_user || 0);
      }
    }

    if (isGroup) {
      const { data: rows } = await supabase
        .from("conversation_members")
        .select("user_id, role, joined_at")
        .eq("conversation_id", conversationId)
        .order("joined_at", { ascending: true })
        .limit(500);

      const ids = (rows ?? []).map((r: any) => r.user_id);
      const { data: profiles } = ids.length > 0
        ? await supabase
            .from("profiles")
            .select("*")
            .in("id", ids)
        : { data: [] as any[] };

      const profileMap = new Map((profiles ?? []).map((p: any) => [p.id, p]));
      const orderedMembers: Profile[] = (rows ?? [])
        .map((r: any) => profileMap.get(r.user_id))
        .filter(Boolean) as Profile[];
      const myRole = (rows ?? []).find((r: any) => r.user_id === user.id)?.role ?? null;

      if (!isCurrent()) return;
      setIsGroupConv(true);
      setGroupMembers(orderedMembers);
      setGroupInfo({ name: conv?.name ?? null, my_role: myRole as any });
      setChannelInfo(
        isChannel
          ? { name: conv?.name ?? "channel", topic: conv?.topic ?? null, rate_limit_per_user: channelRateLimit, is_announcement: !!(conv as any)?.is_announcement, kind: (conv as any)?.kind, voice_occupants: (conv as any)?.voice_occupants }
          : null,
      );
      setOtherUser(null);
      setDmMembers(
        orderedMembers
          .filter((p) => p.id !== user.id)
          .map((p) => ({
            id: p.id,
            username: p.username,
            display_name: (serverMemberInfo[p.id]?.nickname || p.display_name) ?? null,
            avatar_url: p.avatar_url ?? null,
          })),
      );
      return;
    }

    if (!isCurrent()) return;
    setIsGroupConv(false);
    setGroupMembers([]);
    setGroupInfo({ name: null, my_role: null });
    setChannelInfo(null);

    const { data: members } = await supabase
      .from("conversation_members")
      .select("user_id")
      .eq("conversation_id", conversationId)
      .neq("user_id", user.id);

    if (members && members.length > 0) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", members[0].user_id)
        .single();
      if (!isCurrent()) return;
      setOtherUser(profile);
      if (profile) {
        setDmMembers([
          {
            id: profile.id,
            username: profile.username,
            display_name: profile.display_name ?? null,
            avatar_url: profile.avatar_url ?? null,
          },
        ]);
      }
    }
  };

  const fetchMessages = async (loadMore = false) => {
    const showSkeleton = !loadMore && messagesRef.current.length === 0;
    if (showSkeleton) setMessagesLoading(true);
    try {
      await fetchConversationMessages(loadMore, {
      conversationId,
      conversationEpochRef,
      activeConversationRef,
      isDM,
      messagesTable,
      conversationIdProp,
      userId: user?.id,
      ownSenderProfile,
      showReceipts,
      hasMore,
      messagesRef,
      setMessages,
      setHasMore,
      setLoadingMore,
      loadingMoreRef,
      isInitialLoad,
      initialScrollSettledRef,
      userScrolledRef,
      scrollAreaRef,
      fetchReactions,
      supabase,
      });
    } finally {
      if (showSkeleton) setMessagesLoading(false);
    }
  };

  fetchMessagesRef.current = fetchMessages;

  const handleScroll = useCallback(() => {
    const scrollArea = scrollAreaRef.current;
    const scrollViewport = scrollArea?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement | null;

    if (scrollViewport) {
      const distanceFromBottom =
        scrollViewport.scrollHeight - scrollViewport.scrollTop - scrollViewport.clientHeight;
      if (distanceFromBottom > 20) {
        initialScrollSettledRef.current = true;
      }

      if (
        initialScrollSettledRef.current &&
        !loadingMoreRef.current &&
        hasMore &&
        scrollViewport.scrollTop < 600
      ) {
        void fetchMessagesRef.current?.(true);
      }

      const isNearBottom = distanceFromBottom < 150;
      setShowScrollButton(!isNearBottom);
      stickToBottomRef.current = distanceFromBottom < 100;
    }
  }, [hasMore, conversationId]);

  const lastTypingSentRef = useRef(0);
  const handleTyping = useCallback(() => {
    if (!presenceId) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current > 1200) {
      lastTypingSentRef.current = now;
      setTyping(true);
    }

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    typingTimeoutRef.current = setTimeout(() => {
      lastTypingSentRef.current = 0;
      setTyping(false);
    }, 2500);
  }, [setTyping, presenceId]);

  const dispatchMessage = async (
    contentToSend: string,
    previewsToSend: MediaPreview[],
    replyTarget: Message | null,
  ) => {
    if (!conversationId || !user) return;
    if (!canPost) return;

    const now = Date.now();
    sendTimestampsRef.current = sendTimestampsRef.current.filter((t) => now - t < SPAM_WINDOW_MS);
    if (sendTimestampsRef.current.length >= SPAM_MAX_MESSAGES) {
      setShowSpamWarning(true);
      return;
    }
    sendTimestampsRef.current.push(now);

    setTyping(false);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

    setNewMessage("");
    setReplyingTo(null);
    setMediaPreviews([]);

    const tempId = crypto.randomUUID();
    const stillActive = activeConversationRef.current === conversationId;

    const localUrls: string[] = previewsToSend.map((preview) => {
      if (preview.type === "video") return `video:${preview.url}`;
      if (preview.type === "music") {
        return encodeMusic({ url: preview.url, name: preview.file?.name ?? "audio", size: preview.file?.size ?? 0 });
      }
      if (preview.type === "file") {
        return encodeFile({
          url: preview.url,
          name: preview.file?.name ?? "file",
          size: preview.file?.size ?? 0,
          mime: preview.file?.type || "application/octet-stream",
        });
      }
      return preview.url;
    });
    const localImageUrlJson = previewsToSend.length ? JSON.stringify(localUrls) : null;

    const optimisticMessage: Message = {
      id: tempId,
      content: contentToSend,
      sender_id: user.id,
      created_at: new Date().toISOString(),
      read_at: null,
      edited_at: null,
      image_url: localImageUrlJson,
      reply_to_id: replyTarget?.id || null,
      reactions: [],
      replied_message: replyTarget ? {
        id: replyTarget.id,
        content: replyTarget.content,
        sender_id: replyTarget.sender_id,
        sender: replyTarget.sender ? {
          username: replyTarget.sender.username,
          display_name: replyTarget.sender.display_name,
        } : undefined,
      } : undefined,
      sender: ownSenderProfile,
      _status: "sending",
    };

    if (stillActive) {
      stickToBottomRef.current = true;
      setMessages((prev) => [...prev, optimisticMessage]);
      const viewport = scrollAreaRef.current?.querySelector("[data-radix-scroll-area-viewport]") as HTMLElement | null;
      if (viewport && viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 250) {
        viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
      }
    }

    const dropOptimistic = () => {
      pendingOutgoingMessagesRef.current.delete(tempId);
      setMessages((prev) => prev.filter((message) => message.id !== tempId));
    };
    const restoreComposer = () => {
      if (activeConversationRef.current === conversationId) {
        setNewMessage(contentToSend);
        setMediaPreviews(previewsToSend);
        if (replyTarget) setReplyingTo(replyTarget);
      } else {
        previewsToSend.forEach((preview) => URL.revokeObjectURL(preview.url));
      }
    };

    let imageUrlJson: string | null = null;
    if (previewsToSend.length > 0) {
      setUploadingMedia(true);
      try {
        const folder = isDM ? conversationIdProp : channel;
        const urls: string[] = await Promise.all(previewsToSend.map(async (preview) => {
          // Remote GIFs are stored by URL — no download/upload round trip.
          if (preview.type === "image" && preview.remoteUrl) return preview.remoteUrl;
          const sourceFile = preview.pendingFile ? await preview.pendingFile : preview.file;
          if (!sourceFile) throw new Error("Attachment failed to load.");
          const fileToUpload =
            preview.type === "image"
              ? (preview.compressedFile || await compressImageForUpload(sourceFile))
              : sourceFile;

          const fileExt =
            fileToUpload.name.split(".").pop() ||
            (preview.type === "video" ? "mp4" : preview.type === "image" ? "webp" : "bin");
          const fileName = `${user.id}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${fileExt}`;
          const bucket = preview.type === "video" ? "chat-videos" : "chat-images";

          const publicUrl = await uploadChatMedia(bucket, fileName, fileToUpload);
          if (preview.type === "video") {
            return `video:${publicUrl}`;
          } else if (preview.type === "image") {
            return publicUrl;
          } else if (preview.type === "music") {
            return encodeMusic({ url: publicUrl, name: sourceFile.name, size: sourceFile.size });
          }
          return encodeFile({
            url: publicUrl,
            name: sourceFile.name,
            size: sourceFile.size,
            mime: sourceFile.type || "application/octet-stream",
          });
        }));
        imageUrlJson = JSON.stringify(urls);
      } catch (error: any) {
        toast({ title: "Error uploading media", description: error.message, variant: "destructive" });
        setUploadingMedia(false);
        setLoading(false);
        dropOptimistic();
        restoreComposer();
        return;
      } finally {
        setUploadingMedia(false);
      }
    }

    const optimisticImageUrl = imageUrlJson ? await signMessageMedia(imageUrlJson).catch(() => imageUrlJson) : null;

    if (stillActive) {
      pendingOutgoingMessagesRef.current.set(tempId, {
        content: contentToSend,
        reply_to_id: replyTarget?.id || null,
        image_url: imageUrlJson || null,
        created_at: Date.now(),
      });
    }

    const insertPayload: any = {
      sender_id: user.id,
      content: contentToSend,
      reply_to_id: replyTarget?.id || null,
    };
    if (imageUrlJson) insertPayload.image_url = imageUrlJson;
    if (isDM) insertPayload.conversation_id = conversationIdProp;
    setLoading(true);
    const { data, error } = await (supabase as any)
      .from(messagesTable)
      .insert(insertPayload)
      .select()
      .single();

    if (error) {
      console.error("Error sending message:", error);
      toast({ title: "Error sending message", description: error.message, variant: "destructive" });
      dropOptimistic();
      restoreComposer();
    } else {
      pendingOutgoingMessagesRef.current.delete(tempId);
      setMessages((prev) => {
        let index = prev.findIndex((message) => message.id === tempId);
        if (index < 0 && localImageUrlJson) {
          index = prev.findIndex((message) =>
            message.sender_id === user.id && message.image_url === localImageUrlJson);
        }
        if (index < 0) return prev;
        const next = prev.slice();
        const finalImageUrl = optimisticImageUrl ?? data.image_url;
        next[index] = {
          ...prev[index],
          ...data,
          image_url: localImageUrlJson ?? finalImageUrl,
          reactions: prev[index].reactions || [],
          _status: "sent",
        };
        return next;
      });
      const finalImageUrl = optimisticImageUrl ?? data.image_url;
      if (localImageUrlJson && finalImageUrl && finalImageUrl !== localImageUrlJson) {
        void preloadChatMedia(finalImageUrl, 30000).then(() => {
          setMessages((prev) => prev.map((message) =>
            message.id === data.id || message.image_url === localImageUrlJson
              ? { ...message, image_url: finalImageUrl } : message));
          setTimeout(() => previewsToSend.forEach((preview) => URL.revokeObjectURL(preview.url)), 500);
        });
      } else {
        previewsToSend.forEach((preview) => URL.revokeObjectURL(preview.url));
      }
    }
    setLoading(false);
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasText = newMessage.trim().length > 0;
    const hasMedia = mediaPreviews.length > 0;
    if (!hasText && !hasMedia) return;
    await dispatchMessage(newMessage.trim(), mediaPreviews, replyingTo);
  };

  const handleGifSelect = (gif: GifItem) => {
    setGifPickerOpen(false);
    if (!conversationId || !user || !canPost) return;
    // Send the Giphy URL itself as the message media. Viewers' browsers load
    // it straight from Giphy's CDN — no download-to-device or re-upload to
    // our storage, so GIFs send (and appear for everyone) near-instantly.
    const gifPreview: MediaPreview = {
      url: gif.sendUrl,
      remoteUrl: gif.sendUrl,
      type: "image",
    };
    void dispatchMessage(
      newMessage.trim(),
      [...mediaPreviews, gifPreview],
      replyingTo,
    );
  };

  const handleGifSelectMany = (gifs: GifItem[]) => {
    setGifPickerOpen(false);
    if (!conversationId || !user || !canPost || gifs.length === 0) return;
    const room = Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - mediaPreviews.length);
    const gifPreviews: MediaPreview[] = gifs.slice(0, room).map((gif) => ({
      url: gif.sendUrl,
      remoteUrl: gif.sendUrl,
      type: "image",
    }));
    if (gifPreviews.length === 0) return;
    void dispatchMessage(newMessage.trim(), [...mediaPreviews, ...gifPreviews], replyingTo);
  };

  // Discord-style star on GIFs already sent in chat: hover a GIF attachment
  // and click to save it to your favorites (same store as the picker).
  const renderGifFavoriteStar = (url: string, title?: string) => {
    if (!isGifUrl(url)) return null;
    const item = gifItemFromChatUrl(url, title);
    const favorited = favoriteGifIds.has(item.id);
    return (
      <button
        type="button"
        aria-label={favorited ? "Remove from favorites" : "Favorite this GIF"}
        aria-pressed={favorited}
        title={favorited ? "Remove from favorites" : "Favorite this GIF"}
        onClick={(event) => {
          event.stopPropagation();
          toggleFavoriteGif(item);
        }}
        className={`absolute left-1 top-1 z-30 flex h-7 w-7 items-center justify-center rounded-md bg-black/60 backdrop-blur-sm transition-all hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-300 ${
          favorited
            ? "opacity-100"
            : "opacity-0 group-hover/tile:opacity-100 focus-visible:opacity-100"
        }`}
      >
        <Star className={`h-4 w-4 ${favorited ? "fill-yellow-400 text-yellow-400" : "text-white/90"}`} />
      </button>
    );
  };

  const respondToMessageRequest = async (accept: boolean) => {
    if (!conversationIdProp) return;
    const { error } = await supabase.rpc("respond_message_request", {
      _conversation_id: conversationIdProp,
      _accept: accept,
    });
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      return;
    }
    if (accept) {
      setConvMessageRequest((prev) => ({ ...prev, pending: false }));
      toast({ title: "Message request accepted" });
    } else {
      toast({ title: "Message request declined" });
      window.dispatchEvent(
        new CustomEvent("friend-removed", {
          detail: { conversationId: conversationIdProp },
        }),
      );
    }
  };

  const handleStickerSelect = async (sticker: ServerSticker) => {
    if (!conversationId || !user || !canPost) return;
    const ref = encodeSticker({ url: sticker.url, name: sticker.name, server_id: sticker.server_id });
    const tempId = crypto.randomUUID();
    const stillActive = activeConversationRef.current === conversationId;
    const optimisticMessage: Message = {
      id: tempId,
      content: "",
      sender_id: user.id,
      created_at: new Date().toISOString(),
      read_at: null,
      edited_at: null,
      image_url: JSON.stringify([ref]),
      reply_to_id: replyingTo?.id || null,
      reactions: [],
      sender: ownSenderProfile,
      _status: "sending",
    };
    if (stillActive) {
      stickToBottomRef.current = true;
      setMessages((prev) => [...prev, optimisticMessage]);
    }
    const insertPayload: any = {
      sender_id: user.id,
      content: newMessage.trim(),
      reply_to_id: replyingTo?.id || null,
      image_url: JSON.stringify([ref]),
    };
    if (isDM) insertPayload.conversation_id = conversationIdProp;
    const { data, error } = await (supabase as any)
      .from(messagesTable)
      .insert(insertPayload)
      .select()
      .single();
    if (error) {
      toast({ title: "Couldn't send sticker", description: error.message, variant: "destructive" });
      if (stillActive) setMessages((prev) => prev.filter((m) => m.id !== tempId));
      return;
    }
    setNewMessage("");
    setReplyingTo(null);
    if (stillActive) {
      setMessages((prev) => prev.map((m) => (m.id === tempId ? { ...m, ...data, _status: "sent" } : m)));
    }
  };

  const addFilesToPreview = (files: File[]) => {
    const validFiles: MediaPreview[] = [];
    for (const file of files) {
      if ((file.size === 0 && !file.type) || file.name.endsWith('/')) {
        toast({
          title: "Folders can't be attached",
          description: `Skipped "${file.name}" — only files are allowed.`,
          variant: "destructive",
        });
        continue;
      }
      const kind = classifyFile(file);
      const bucket: ChatUploadBucket = kind === "video" ? "chat-videos" : "chat-images";
      if (exceedsChatUploadSize(file, bucket)) {
        toast({
          title: `${file.name} is too large`,
          description: `Maximum file size is ${chatUploadLimitLabel(bucket)}.`,
          variant: "destructive",
        });
        continue;
      }
      const preview: MediaPreview = {
        file,
        url: URL.createObjectURL(file),
        type: kind,
      };
      validFiles.push(preview);
    }
    if (validFiles.length === 0) return;
    const remaining = MAX_ATTACHMENTS_PER_MESSAGE - mediaPreviews.length;
    if (remaining <= 0) {
      for (const preview of validFiles) URL.revokeObjectURL(preview.url);
      toast({
        title: "Attachment limit reached",
        description: `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`,
        variant: "destructive",
      });
      return;
    }
    const accepted = validFiles.slice(0, remaining);
    for (const preview of validFiles.slice(remaining)) URL.revokeObjectURL(preview.url);
    if (accepted.length < validFiles.length) {
      toast({
        title: "Attachment limit reached",
        description: `Only the first ${MAX_ATTACHMENTS_PER_MESSAGE} files were added.`,
        variant: "destructive",
      });
    }
    for (const preview of accepted) {
      if (preview.type !== "image") continue;
      const file = preview.file;
      preCompressImage(file).then((compressedFile) => {
        if (compressedFile !== file) {
          setMediaPreviews((prev) => prev.map((p) =>
            p.file === file ? { ...p, compressedFile } : p
          ));
        }
      }).catch(() => {
      });
    }
    setMediaPreviews((prev) => {
      const room = MAX_ATTACHMENTS_PER_MESSAGE - prev.length;
      if (room <= 0) {
        for (const preview of accepted) URL.revokeObjectURL(preview.url);
        return prev;
      }
      const take = accepted.slice(0, room);
      for (const preview of accepted.slice(room)) URL.revokeObjectURL(preview.url);
      return [...prev, ...take];
    });
  };

  const windowPasteRef = useRef({ canAttach: false, onFiles: (_files: File[]) => { void 0; } });
  useEffect(() => {
    windowPasteRef.current = {
      canAttach: Boolean(isActive) && !openThreadId && canPostChat && !isVoiceChannel,
      onFiles: addFilesToPreview,
    };
  });
  useEffect(() => {
    const onWindowPaste = (event: ClipboardEvent) => {
      if (!windowPasteRef.current.canAttach) return;
      const target = event.target as HTMLElement | null;
      if (target && typeof target.closest === "function" && target.closest("input, textarea, [contenteditable]")) return;
      const data = event.clipboardData;
      if (!data) return;
      const files: File[] = [];
      if (data.files.length > 0) {
        for (const file of Array.from(data.files)) files.push(pastedFileWithName(file));
      } else if (data.items) {
        for (const item of Array.from(data.items)) {
          if (item.kind !== "file") continue;
          const file = item.getAsFile();
          if (file) files.push(pastedFileWithName(file));
        }
      }
      const valid = files.filter((f) => !((f.size === 0 && !f.type) || f.name.endsWith("/")));
      if (valid.length === 0) return;
      event.preventDefault();
      windowPasteRef.current.onFiles(valid);
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, []);

  const removePreview = (index: number) => {
    setMediaPreviews((prev) => {
      const target = prev[index];
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((_, i) => i !== index);
    });
  };

  const startEditing = (message: Message) => {
    setEditingMessageId(message.id);
    setEditContent(message.content);
  };

  const cancelEditing = () => {
    setEditingMessageId(null);
    setEditContent("");
  };

  const saveEdit = async () => {
    if (!editingMessageId || !editContent.trim()) return;

    const { error } = await (supabase as any)
      .from(messagesTable)
      .update({
        content: editContent.trim(),
        edited_at: new Date().toISOString(),
      })
      .eq("id", editingMessageId);

    if (error) {
      console.error("Error editing message:", error);
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === editingMessageId
            ? { ...m, content: editContent.trim(), edited_at: new Date().toISOString() }
            : m
        )
      );
    }
    cancelEditing();
  };

  const hoveredMessageIdRef = useRef<string | null>(null);

  const deleteMessageById = async (messageId: string) => {
    const removedIndex = messages.findIndex((m) => m.id === messageId);
    if (removedIndex === -1) return;
    const removed = messages[removedIndex];
    // Optimistic removal; reinserted at its original spot if the server rejects.
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
    if (editingMessageId === messageId) cancelEditing();
    if (replyingTo?.id === messageId) setReplyingTo(null);
    if (hoveredMessageIdRef.current === messageId) hoveredMessageIdRef.current = null;

    const { error } = activeServerId
      ? await (supabase as any).rpc("delete_server_message", { _message_id: messageId })
      : await (supabase as any).from(messagesTable).delete().eq("id", messageId);
    if (error) {
      console.error("Error deleting message:", error);
      setMessages((prev) =>
        prev.some((m) => m.id === messageId)
          ? prev
          : [...prev.slice(0, removedIndex), removed, ...prev.slice(removedIndex)],
      );
      toast({ title: "Error deleting message", variant: "destructive" });
    }
  };

  const deleteMessage = async () => {
    if (!deleteMessageId) return;
    const messageId = deleteMessageId;
    setDeleteMessageId(null);
    await deleteMessageById(messageId);
  };

  // Shift+Backspace while hovering your own message deletes it instantly,
  // no confirmation. Refs (not state) so hovering never re-renders the list;
  // the listener is registered once and reads the latest values via liveRef.
  const liveRef = useRef({ messages, user, editingMessageId });
  useEffect(() => {
    liveRef.current = { messages, user, editingMessageId };
  });
  const deleteByIdRef = useRef(deleteMessageById);
  useEffect(() => {
    deleteByIdRef.current = deleteMessageById;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Backspace" ||
        !event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.repeat
      ) {
        return;
      }
      const hoveredId = hoveredMessageIdRef.current;
      if (!hoveredId) return;
      const {
        messages: currentMessages,
        user: currentUser,
        editingMessageId: currentEditingId,
      } = liveRef.current;
      if (!currentUser || currentEditingId) return;
      const target = currentMessages.find((m) => m.id === hoveredId);
      if (!target || target.sender_id !== currentUser.id || target._status === "sending") return;
      event.preventDefault();
      void deleteByIdRef.current(target.id);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const toggleReaction = async (messageId: string, emoji: string) => {
    if (!user) return;
    if (isServerChannel && myChannelBits != null && (timedOutActive || !hasPerm(channelBits, PERMISSIONS.ADD_REACTIONS))) return;

    setOpenEmojiPopover(null);

    const message = messages.find((m) => m.id === messageId);
    const existingReaction = message?.reactions?.find(
      (r) => r.user_id === user.id && r.emoji === emoji
    );
    const previousReactions = message?.reactions || [];

    const revert = () => {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions: previousReactions } : m))
      );
    };

    if (existingReaction) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, reactions: (m.reactions || []).filter((r) => r.id !== existingReaction.id) }
            : m
        )
      );
      const { error } = await supabase
        .from("message_reactions")
        .delete()
        .eq("id", existingReaction.id)
        .eq("user_id", user.id);
      if (error) {
        console.error("Error removing reaction:", error);
        revert();
        toast({ title: "Error", description: "Failed to remove reaction", variant: "destructive" });
      }
    } else {
      const tempReaction: Reaction = {
        id: crypto.randomUUID(),
        message_id: messageId,
        user_id: user.id,
        emoji,
      };
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, reactions: [...(m.reactions || []), tempReaction] }
            : m
        )
      );
      const { error } = await supabase.from("message_reactions").insert({
        message_id: messageId,
        user_id: user.id,
        emoji,
      });
      if (error) {
        console.error("Error adding reaction:", error);
        revert();
        toast({ title: "Error", description: "Failed to add reaction", variant: "destructive" });
      }
    }
  };

  const saveMediaAttachment = async (media: SavableMedia) => {
    const saved = await downloadMediaFile(media.url, media.kind);
    if (saved) return;
    const opened = window.open(media.url, "_blank", "noopener,noreferrer");
    if (!opened) {
      toast({ title: "Couldn't save media", variant: "destructive" });
    }
  };

  const copyMediaImage = async (media: SavableMedia) => {
    try {
      await copyImageToClipboard(media.url);
      toast({ title: "Image copied to clipboard" });
    } catch {
      toast({ title: "Couldn't copy image", description: "This browser does not allow copying images to the clipboard.", variant: "destructive" });
    }
  };

  const handleMessageMenuAction = (menuMessage: Message, action: string, clickedMedia?: SavableMedia | null) => {
    if (action.startsWith("react:")) {
      void toggleReaction(menuMessage.id, action.slice("react:".length));
      return;
    }
    switch (action) {
      case "reply":
        setReplyingTo(menuMessage);
        break;
      case "edit":
        startEditing(menuMessage);
        break;
      case "react":
        setOpenEmojiPopover(menuMessage.id);
        break;
      case "delete":
        setDeleteMessageId(menuMessage.id);
        break;
      case "pin":
        void togglePin(menuMessage);
        break;
      case "saveMedia": {
        const media = clickedMedia ?? firstSavableMedia(menuMessage.image_url);
        if (media) void saveMediaAttachment(media);
        break;
      }
      case "copyImage": {
        const media = clickedMedia ?? firstSavableMedia(menuMessage.image_url);
        if (media?.kind === "image") void copyMediaImage(media);
        break;
      }
      case "forward":
        setForwardMessage(menuMessage);
        break;
      case "copyText": {
        // GIF-only messages copy the GIF's own link, not the message text.
        void (async () => {
          const gifUrl = await resolveGifCopyUrl(menuMessage).catch(() => null);
          if (gifUrl) {
            await navigator.clipboard.writeText(gifUrl);
            toast({ title: "GIF link copied" });
            return;
          }
          await navigator.clipboard.writeText(menuMessage.content || "");
          toast({ title: "Copied to clipboard" });
        })().catch(() => toast({ title: "Copy failed", variant: "destructive" }));
        break;
      }
      case "copyId":
        void navigator.clipboard
          .writeText(menuMessage.id)
          .then(() => toast({ title: "Message ID copied" }))
          .catch(() => toast({ title: "Copy failed", variant: "destructive" }));
        break;
      case "report":
        setReportMessage(menuMessage);
        break;
      case "thread":
        void openThreadForMessage(menuMessage);
        break;
    }
  };

  const canThread = !!channelInfo && isDM;

  const openThreadForMessage = async (message: Message) => {
    if (message.thread_conversation_id) {
      setOpenThreadId(message.thread_conversation_id);
      return;
    }
    setThreadCreateMessage(message);
  };

  const getChatMenuBounds = () => {
    const root = scrollAreaRef.current;
    const viewport = root?.querySelector?.("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    return (viewport ?? root)?.getBoundingClientRect() ?? null;
  };

  const getStatusIcon = (message: Message, isOwn: boolean, showReadStatus = true) => {
    if (!isOwn) return null;
    if (!showReceipts) return null;
    if (message._status === "read" && !showReadStatus) return null;

    switch (message._status) {
      case "sending":
        return <Clock className="h-3 w-3 animate-spin text-primary-foreground/50" />;
      case "read":
        return <CheckCheck className="h-3 w-3 text-emerald-300" />;
      case "delivered":
        return <CheckCheck className="h-3 w-3 text-primary-foreground/70" />;
      case "sent":
      default:
        return <Check className="h-3 w-3 text-amber-200" />;
    }
  };

  const formatMessageTime = (dateString: string) => {
    const date = parseServerDate(dateString);
    if (!date) return "";
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  const formatMessageDate = (dateString: string) => {
    const date = parseServerDate(dateString);
    if (!date) return dateString;
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();

    const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    if (isToday) {
      return `Today, ${time}`;
    } else if (isYesterday) {
      return `Yesterday, ${time}`;
    } else {
      return `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
    }
  };

  // Timeline = chat messages + persisted call-history rows, merged by time.
  const renderItems = useMemo<CallTimelineMessage[]>(() => {
    if (!callEntries.length) return messages;
    const extras: CallTimelineMessage[] = callEntries.map((entry) => ({
      id: `call:${entry.id}`,
      conversation_id: entry.conversation_id,
      sender_id: entry.caller_id,
      content: "",
      created_at: entry.rang_at || entry.answered_at || entry.ended_at || "",
      edited_at: null,
      delivered_at: null,
      read_at: null,
      image_url: null,
      reply_to_id: null,
      call_entry: entry,
    }));
    return [...messages, ...extras].sort(
      (a, b) => serverDateMs(a.created_at) - serverDateMs(b.created_at),
    );
  }, [messages, callEntries]);

  const getDateLabel = (dateString: string) => {
    const date = parseServerDate(dateString);
    if (!date) return "";
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday = date.toDateString() === yesterday.toDateString();
    if (isToday) return "Today";
    if (isYesterday) return "Yesterday";
    return date.toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" });
  };

  const shouldShowDateLabel = (index: number) => {
    if (index === 0) return true;
    const current = serverDateMs(renderItems[index].created_at);
    const previous = serverDateMs(renderItems[index - 1].created_at);
    if (Number.isNaN(current) || Number.isNaN(previous)) return false;
    return new Date(current).toDateString() !== new Date(previous).toDateString();
  };

  const groupReactions = (reactions: Reaction[]) => {
    const grouped: { [emoji: string]: { count: number; userIds: string[] } } = {};
    reactions.forEach((r) => {
      if (!grouped[r.emoji]) {
        grouped[r.emoji] = { count: 0, userIds: [] };
      }
      grouped[r.emoji].count++;
      grouped[r.emoji].userIds.push(r.user_id);
    });
    return grouped;
  };

  const isOtherUserTyping = otherUser && typingUsers.has(otherUser.id);

  const [typingProfileNames, setTypingProfileNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const known = new Set<string>();
    if (otherUser) known.add(otherUser.id);
    for (const m of groupMembers) known.add(m.id);
    const missing = [...typingUsers].filter(
      (id) => id !== user?.id && !known.has(id) && !typingProfileNames[id],
    );
    if (missing.length === 0) return;
    let cancelled = false;
    void supabase
      .from("profiles")
      .select("id, username, display_name")
      .in("id", missing)
      .then(({ data }) => {
        if (cancelled || !data?.length) return;
        setTypingProfileNames((prev) => {
          const next = { ...prev };
          for (const p of data as Array<{ id: string; username: string | null; display_name: string | null }>) {
            next[p.id] = p.display_name || p.username || "Someone";
          }
          return next;
        });
      });
    return () => { cancelled = true; };
  }, [typingUsers, otherUser, groupMembers, user?.id, typingProfileNames]);

  const typingNameFor = (id: string) => {
    if (serverMemberInfo[id]?.nickname) return serverMemberInfo[id].nickname;
    if (otherUser?.id === id) return otherUser.display_name || otherUser.username || "Someone";
    const gm = groupMembers.find((m) => m.id === id);
    if (gm) return gm.display_name || gm.username || "Someone";
    return typingProfileNames[id] || "Someone";
  };
  const otherTypingIds = [...typingUsers].filter((id) => id !== user?.id);
  const typingLabel = (() => {
    if (otherTypingIds.length === 0 || (isDM && !isGroupConv)) return null;
    if (otherTypingIds.length === 1) return `${typingNameFor(otherTypingIds[0])} is typing…`;
    if (otherTypingIds.length === 2) {
      return `${typingNameFor(otherTypingIds[0])} and ${typingNameFor(otherTypingIds[1])} are typing…`;
    }
    return `${otherTypingIds.length} people are typing…`;
  })();

  if (!conversationId) {
    return (
      <div className="flex-1 flex items-center justify-center bg-background">
        <div className="text-center text-muted-foreground">
          <p className="text-lg">Select a conversation to start chatting</p>
        </div>
      </div>
    );
  }

  if (isServerChannel && myChannelBits != null && !hasPerm(channelBits, PERMISSIONS.VIEW_CHANNEL)) {
    return (
      <div className="flex-1 flex items-center justify-center bg-background">
        <div className="text-center text-muted-foreground">
          <p className="text-lg">You don&apos;t have permission to view this channel.</p>
        </div>
      </div>
    );
  }

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!canPost) return;
    if (!Array.from(e.dataTransfer.types || []).includes("Files")) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  };
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!canPost) return;
    if (!Array.from(e.dataTransfer.types || []).includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!canPost) return;
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDraggingFiles(false);
  };
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!canPost) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);

    const files: File[] = [];
    if (e.dataTransfer.items) {
      for (const item of Array.from(e.dataTransfer.items)) {
        if (item.kind !== "file") continue;
        const entry = (item as any).webkitGetAsEntry?.();
        if (entry?.isDirectory) {
          toast({
            title: "Folders can't be attached",
            description: `Skipped "${entry.name}" — only files are allowed.`,
            variant: "destructive",
          });
          continue;
        }
        const file = item.getAsFile();
        if (file && !((file.size === 0 && !file.type) || file.name.endsWith('/'))) {
          files.push(file);
        }
      }
    } else {
      for (const file of Array.from(e.dataTransfer.files || [])) {
        if (!((file.size === 0 && !file.type) || file.name.endsWith('/'))) {
          files.push(file);
        }
      }
    }
    if (files.length > 0) addFilesToPreview(files);
  };

  return (
    <div
      className="flex-1 flex flex-col bg-background h-full overflow-hidden relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDraggingFiles && canPost && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm border-2 border-dashed border-primary m-2 rounded-lg pointer-events-none">
          <div className="text-center">
            <Paperclip className="h-10 w-10 mx-auto mb-2 text-primary" />
            <p className="text-sm font-medium">Drop files to attach</p>
            <p className="text-xs text-muted-foreground">Up to {chatUploadLimitLabel("chat-images")} each</p>
          </div>
        </div>
      )}
      <ChatHeader
        isMobile={isMobile}
        onBack={onBack}
        onOpenServerNav={onOpenServerNav}
        isDM={isDM}
        isGroupConv={isGroupConv}
        isAnnouncements={isAnnouncements}
        isGlobal={isGlobal}
        channelTitle={channelTitle}
        userId={user?.id}
        otherUser={otherUser}
        groupMembers={groupMembers}
        groupInfo={groupInfo}
        isServerChannel={!!channelInfo}
        channelTopic={channelInfo?.topic ?? null}
        typingUsers={typingUsers}
        typingLabel={typingLabel}
        isOtherUserTyping={isOtherUserTyping}
        messages={messages}
        pinnedMessages={pinnedMessages}
        myUsername={myUsername}
        myRoleIds={myRoleIds}
        mentionRoles={mentionRoleMap}
        mentionChannels={mentionChannelsMap}
        onChannelClick={handleChannelMentionClick}
        muted={muted}
        onToggleMute={toggleMute}
        onOpenGroupSettings={() => setGroupSettingsOpen(true)}
        onOpenProfile={setProfileUserId}
        onJumpToMessage={scrollToMessage}
        onStartCall={isDM ? startCall : undefined}
        callActive={!!activeCall}
      />
      <ScrollArea className="flex-1 overscroll-contain relative [&>[data-radix-scroll-area-viewport]>div]:!block [&>[data-radix-scroll-area-viewport]>div]:!min-w-0 [&>[data-radix-scroll-area-viewport]>div]:!w-full" ref={scrollAreaRef} onScrollCapture={handleScroll}>
        <div className="px-3 sm:px-4 py-2 sm:p-4 flex flex-col min-h-full w-full min-w-0 max-w-full overflow-x-hidden">
          {loadingMore && (
            <div className="flex justify-center py-2">
              <div className="h-5 w-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          )}
          {!hasMore && (
            <div className="text-center text-muted-foreground text-xs py-2">
              {renderItems.length === 0
                ? `This is the beginning of your conversation${
                    isDM && isGroupConv && groupInfo.name
                      ? ` in ${groupInfo.name}`
                      : isDM && otherUser
                      ? ` with ${otherUser.display_name || otherUser.username}`
                      : ""
                  }`
                : "Beginning of conversation"}
            </div>
          )}
          {messagesLoading && renderItems.length === 0 && <MessageListSkeleton />}
          {(() => renderItems.map((message, index) => {
            const isOwn = message.sender_id === user?.id;
            const nextMessage = renderItems[index + 1];
            const prevMessage = index > 0 ? renderItems[index - 1] : null;
            const continuesReadChain = message._status === "read"
              && nextMessage?.sender_id === message.sender_id
              && nextMessage._status === "read"
              && serverDateMs(nextMessage.created_at) - serverDateMs(message.created_at) <= 5 * 60 * 1000;

            const prevGap = prevMessage
              ? serverDateMs(message.created_at) - serverDateMs(prevMessage.created_at)
              : NaN;
            const isChainStart = !prevMessage
              || prevMessage.sender_id !== message.sender_id
              || shouldShowDateLabel(index)
              || !Number.isFinite(prevGap)
              || prevGap < 0
              || prevGap > 5 * 60 * 1000;
            const nextGap = nextMessage
              ? serverDateMs(nextMessage.created_at) - serverDateMs(message.created_at)
              : NaN;
            const isChainEnd = !nextMessage
              || nextMessage.sender_id !== message.sender_id
              || (index + 1 < renderItems.length && shouldShowDateLabel(index + 1))
              || !Number.isFinite(nextGap)
              || nextGap < 0
              || nextGap > 5 * 60 * 1000;
            const isEditing = editingMessageId === message.id;
            const groupedReactions = groupReactions(message.reactions || []);
            const senderRoleInfo = message.sender_id ? serverMemberInfo[message.sender_id] : undefined;
            const senderDisplayName = senderRoleInfo?.nickname || message.sender?.display_name || message.sender?.username || "Unknown";

            const callEntry = (message as CallTimelineMessage).call_entry;
            if (callEntry) {
              return (
                <div key={message.id} className="relative">
                  {shouldShowDateLabel(index) && (
                    <div className="flex items-center gap-3 my-3 px-2">
                      <div className="flex-1 h-px bg-muted-foreground/30" />
                      <span className="text-xs text-muted-foreground whitespace-nowrap">
                        {getDateLabel(message.created_at)}
                      </span>
                      <div className="flex-1 h-px bg-muted-foreground/30" />
                    </div>
                  )}
                  <CallHistoryRow entry={callEntry} />
                </div>
              );
            }

            const senderBlocked = !isDM && !isOwn && isBlocked(message.sender_id);
            if (senderBlocked && !revealedBlocked.has(message.id)) {
              return (
                <div key={message.id} className="px-2 sm:px-3 py-1">
                  <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    <span className="flex-1">This message was sent by a user you blocked.</span>
                    <button
                      onClick={() =>
                        setRevealedBlocked((prev) => new Set(prev).add(message.id))
                      }
                      className="shrink-0 rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-muted transition-colors"
                    >
                      Show message
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div key={message.id} className="relative">
                {isMobile && canPost && (
                  <div
                    className="absolute inset-y-0 left-0 flex items-center pl-3 sm:pl-4 pointer-events-none z-0 opacity-0 transition-opacity duration-200"
                    data-swipe-bg={message.id}
                  >
                    <Reply className="h-5 w-5 text-primary" />
                  </div>
                )}
                {shouldShowDateLabel(index) && (
                  <div className="flex items-center gap-3 my-3 px-2">
                    <div className="flex-1 h-px bg-muted-foreground/30" />
                    <span className="text-xs text-muted-foreground whitespace-nowrap">
                      {getDateLabel(message.created_at)}
                    </span>
                    <div className="flex-1 h-px bg-muted-foreground/30" />
                  </div>
                )}
                <div
                  ref={(el) => {
                    if (el) messageRefs.current.set(message.id, el);
                  }}
                  onMouseEnter={
                    isOwn ? () => { hoveredMessageIdRef.current = message.id; } : undefined
                  }
                  onMouseLeave={
                    isOwn
                      ? () => {
                          if (hoveredMessageIdRef.current === message.id) {
                            hoveredMessageIdRef.current = null;
                          }
                        }
                      : undefined
                  }
                  className={`relative flex gap-1.5 sm:gap-3 group transition-colors duration-200 rounded-xl px-2 sm:px-3 ${isChainStart ? 'py-1.5' : 'py-0.5'} items-start min-w-0 ${isOwn ? 'justify-end' : 'justify-start'} ${
                    isOwn
                      ? 'hover:bg-primary/[0.06]'
                      : messageMentionsMe(message.content, myUsername, myRoleIds) && message.sender_id !== user?.id
                      ? 'ring-1 ring-destructive/40 bg-destructive/[0.04]'
                      : 'hover:bg-muted/50'
                  } ${isMobile ? 'select-none [-webkit-touch-callout:none] [touch-action:pan-y]' : ''}`}

                  style={{ willChange: 'transform' }}
                  onContextMenuCapture={(e) => {
                    e.preventDefault();
                    if (isMobile) return;
                    let clickedMedia: SavableMedia | null = null;
                    const holder =
                      e.target instanceof Element ? e.target.closest("[data-save-media]") : null;
                    if (holder) {
                      const kind = holder.getAttribute("data-save-media") === "video" ? "video" : "image";
                      const url =
                        kind === "video"
                          ? holder.getAttribute("data-media-url") ||
                            (holder.querySelector("video") as HTMLVideoElement | null)?.currentSrc ||
                            ""
                          : (holder as HTMLImageElement).currentSrc ||
                            holder.getAttribute("src") ||
                            "";
                      if (url) clickedMedia = { url, kind };
                    }
                    setActionMenu({ x: e.clientX, y: e.clientY, message, media: clickedMedia });
                  }}
                  onTouchStart={(e) => {
                    if (!isMobile) return;
                    const startY = e.touches[0]?.clientY ?? 0;
                    const startX = e.touches[0]?.clientX ?? 0;
                    (e.currentTarget as any).__lpStart = { x: startX, y: startY };
                    longPressFiredRef.current = false;
                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                    try { window.getSelection()?.removeAllRanges(); } catch { void 0; }
                    swipeStateRef.current = null;
                    const bg = e.currentTarget.parentElement?.querySelector(`[data-swipe-bg="${message.id}"]`) as HTMLElement | null;
                    if (bg) { bg.style.opacity = '0'; bg.style.transition = ''; }
                    e.currentTarget.style.transform = '';
                    e.currentTarget.style.transition = '';
                    longPressTimerRef.current = setTimeout(() => {
                      longPressFiredRef.current = true;
                      try { (navigator as any).vibrate?.(15); } catch { void 0; }
                      try { window.getSelection()?.removeAllRanges(); } catch { void 0; }
                      if (activeConversationRef.current !== conversationId) return;
                      setMobileActionMessage(message);
                    }, 400);
                  }}
                  onTouchMove={(e) => {
                    const start = (e.currentTarget as any).__lpStart;
                    if (start) {
                      const dx = Math.abs((e.touches[0]?.clientX ?? 0) - start.x);
                      const dy = Math.abs((e.touches[0]?.clientY ?? 0) - start.y);
                      if (dx > 8 || dy > 8) {
                        if (longPressTimerRef.current) {
                          clearTimeout(longPressTimerRef.current);
                          longPressTimerRef.current = null;
                        }
                      }
                    }
                    const swipeStart = (e.currentTarget as any).__lpStart?.x;
                    if (typeof swipeStart === 'number') {
                      const currentX = e.touches[0]?.clientX ?? 0;
                      const deltaX = currentX - swipeStart;
                      if (deltaX > 0 && deltaX > Math.abs((e.touches[0]?.clientY ?? 0) - (e.currentTarget as any).__lpStart.y)) {
                        const maxSwipe = 100;
                        const translateX = Math.min(deltaX, maxSwipe);
                        e.currentTarget.style.transform = `translateX(${translateX}px)`;
                        e.currentTarget.style.transition = 'none';
                        const bg = e.currentTarget.parentElement?.querySelector(`[data-swipe-bg="${message.id}"]`) as HTMLElement | null;
                        if (bg) {
                          bg.style.transition = 'none';
                          bg.style.opacity = String(Math.min(translateX / 60, 1));
                        }
                        if (deltaX > 10) {
                          swipeStateRef.current = { messageId: message.id, startX: swipeStart, active: true };
                        }
                      }
                    }
                  }}
                  onTouchEnd={(e) => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                    if (longPressFiredRef.current) {
                      e.preventDefault();
                    }
                    const swipe = swipeStateRef.current;
                    if (swipe && swipe.messageId === message.id) {
                      const el = messageRefs.current.get(message.id);
                      if (el) {
                        el.style.transition = 'transform 0.25s ease';
                        el.style.transform = '';
                      }
                      const bg = el?.parentElement?.querySelector(`[data-swipe-bg="${message.id}"]`) as HTMLElement | null;
                      if (bg) {
                        bg.style.transition = 'opacity 0.25s ease';
                        bg.style.opacity = '0';
                      }
                      if (swipe.active && e.changedTouches[0] && !uploadingMedia) {
                        const endX = e.changedTouches[0].clientX;
                        if (endX - swipe.startX > 80) {
                          setReplyingTo(message);
                        }
                      }
                      swipeStateRef.current = null;
                    }
                  }}
                  onTouchCancel={() => {
                    if (longPressTimerRef.current) {
                      clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = null;
                    }
                    const swipe = swipeStateRef.current;
                    if (swipe && swipe.messageId === message.id) {
                      const el = messageRefs.current.get(message.id);
                      if (el) {
                        el.style.transition = 'transform 0.25s ease';
                        el.style.transform = '';
                      }
                      const bg = el?.parentElement?.querySelector(`[data-swipe-bg="${message.id}"]`) as HTMLElement | null;
                      if (bg) {
                        bg.style.transition = 'opacity 0.25s ease';
                        bg.style.opacity = '0';
                      }
                      swipeStateRef.current = null;
                    }
                  }}
                >
                {messageMentionsMe(message.content, myUsername, myRoleIds) && message.sender_id !== user?.id && (
                  <span
                    className="absolute top-1 right-1 z-10 inline-flex items-center justify-center h-3 w-3 rounded-full bg-destructive ring-2 ring-background pointer-events-none"
                    title="You were mentioned"
                  />
                )}
                {!isChainStart && isOwn && isChainEnd && (
                  <span className="absolute bottom-0.5 right-2 inline-flex items-center">
                    {getStatusIcon(message, isOwn)}
                  </span>
                )}

                {!isChainStart ? (
                  <div className="relative w-7 sm:w-8 flex-shrink-0">
                    <span className="absolute inset-x-0 top-1 hidden group-hover:block text-center text-[10px] leading-tight text-muted-foreground/70 whitespace-nowrap">
                      {formatMessageTime(message.created_at)}
                    </span>
                  </div>
                ) : message.sender_id && message.sender_id !== user?.id ? (

                  <Popover>
                    <PopoverTrigger asChild>
                      <button type="button" className="flex-shrink-0 rounded-full focus:outline-none focus-visible:outline-none mt-0.5">
                        <Avatar className="h-7 w-7 sm:h-8 sm:w-8">
                          <AvatarImage src={message.sender?.avatar_url || undefined} />
                          <AvatarFallback>
                            {message.sender?.username?.[0]?.toUpperCase() || "?"}
                          </AvatarFallback>
                        </Avatar>
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-44 p-1">
                      <Button
                        variant="ghost"
                        className="w-full justify-start h-9"
                        onClick={() => setProfileUserId(message.sender_id!)}
                      >
                        View Profile
                      </Button>
                    </PopoverContent>
                  </Popover>
                ) : (
                  <Avatar className="h-7 w-7 sm:h-8 sm:w-8 flex-shrink-0 mt-0.5">
                    <AvatarImage src={message.sender?.avatar_url || undefined} />
                    <AvatarFallback>
                      {message.sender?.username?.[0]?.toUpperCase() || "?"}
                    </AvatarFallback>
                  </Avatar>
                )}

                <div className="flex-1 min-w-0">

                  {isEditing ? (
                    <div className="flex gap-2 items-end">
                      <AutoResizeTextarea
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="min-w-[200px] min-h-[40px] py-2"
                        maxRows={23}
                        autoFocus
                        onKeyDown={(e) => {
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !isMobile &&
                            !(e.nativeEvent as KeyboardEvent).isComposing
                          ) {
                            e.preventDefault();
                            saveEdit();
                          }
                          if (e.key === "Escape") cancelEditing();
                        }}
                      />
                      <Button size="icon" variant="ghost" onClick={saveEdit}>
                        <Check className="h-4 w-4" />
                      </Button>
                      <Button size="icon" variant="ghost" onClick={cancelEditing}>
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <div className="flex items-start gap-1 min-w-0">
                      <div className="relative flex-1 min-w-0 overflow-hidden">
                        {isChainStart && (
                        <div className="flex items-center gap-x-1.5 gap-y-0.5 mb-0.5 flex-wrap min-w-0">
                          <button
                            type="button"
                            onClick={() => message.sender_id && setProfileUserId(message.sender_id)}
                            style={senderRoleInfo?.color ? { color: senderRoleInfo.color } : undefined}
                            className="font-semibold text-[13px] sm:text-sm text-foreground truncate max-w-[58vw] sm:max-w-none hover:underline focus:outline-none focus-visible:underline cursor-pointer text-left"
                          >
                            {senderDisplayName}
                          </button>
                          {senderRoleInfo?.isOwner && (
                            <span title="Server Owner" role="img" aria-label="Server Owner" className="inline-flex flex-shrink-0 text-amber-500">
                              <Crown className="h-4 w-4" />
                            </span>
                          )}
                          {senderRoleInfo?.roleName && (
                            <span
                              className="inline-flex max-w-[140px] flex-shrink-0 items-center gap-1 rounded bg-muted/60 px-1.5 py-px text-[10px] font-semibold leading-tight text-muted-foreground"
                              style={senderRoleInfo.color ? { color: senderRoleInfo.color, backgroundColor: `color-mix(in srgb, ${senderRoleInfo.color} 16%, transparent)` } : undefined}
                            >
                              {senderRoleInfo.color && (
                                <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: senderRoleInfo.color }} />
                              )}
                              <span className="truncate">{senderRoleInfo.roleName}</span>
                            </span>
                          )}
                          {senderRoleInfo?.tagServerId && senderRoleInfo.tagServerId === activeServerId && currentServerTag.name && (
                            <ServerTagPill badge={currentServerTag.badge} name={currentServerTag.name} color={currentServerTag.color} />
                          )}
                          <span className="text-xs text-muted-foreground">
                            {formatMessageDate(message.created_at)}
                          </span>
                          {message.edited_at && (
                            <span
                              className="text-[10px] italic text-muted-foreground/80"
                              title={`Edited ${formatMessageDate(message.edited_at)}`}
                            >
                              (edited)
                            </span>
                          )}
                          {isOwn && isChainEnd && getStatusIcon(message, isOwn, !continuesReadChain)}
                        </div>
                        )}

                        <div className={`text-foreground break-words min-w-0 ${message.is_forwarded ? "border-l-2 border-white/70 pl-2 sm:pl-2.5" : ""}`}>
                          {message.is_forwarded && (
                            <div className="flex items-center gap-1.5 mb-1">
                              <Forward className="h-3.5 w-3.5 text-muted-foreground" />
                              <span className="text-xs font-bold text-foreground/90">Forwarded</span>
                            </div>
                          )}
                          {!isChainStart && message.edited_at && (
                            <span
                              className="text-[10px] italic text-muted-foreground/80 mr-1"
                              title={`Edited ${formatMessageDate(message.edited_at)}`}
                            >
                              (edited)
                            </span>
                          )}
                          {message.replied_message && (
                            <button
                              type="button"
                              onClick={() => scrollToMessage(message.replied_message!.id)}
                              className="mb-1 flex max-w-full items-center gap-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
                            >
                              <Reply className="h-3.5 w-3.5 flex-shrink-0" />
                              <span className="flex-shrink-0 font-medium text-foreground/80">
                                @{message.replied_message.sender?.display_name || message.replied_message.sender?.username || "Unknown"}
                              </span>
                              <span className="min-w-0 truncate">
                                {message.replied_message.content?.startsWith("[[poll:")
                                  ? "[Poll]"
                                  : message.replied_message.content || "[Image]"}
                              </span>
                            </button>
                          )}
                          {message.image_url && (() => {
                            let mediaUrls: string[] = [];
                            try {
                              const parsed = JSON.parse(message.image_url);
                              mediaUrls = Array.isArray(parsed) ? parsed : [message.image_url];
                            } catch {
                              mediaUrls = [message.image_url];
                            }

                            const audioMessages = mediaUrls.filter(url => url.startsWith('audio:'));
                            const videos = mediaUrls.filter(url => url.startsWith('video:'));
                            const musicItems = mediaUrls.filter(url => url.startsWith('music:'));
                            const fileItems = mediaUrls.filter(url => url.startsWith('file:'));
                            const stickerItems = mediaUrls.filter(url => url.startsWith('sticker:'));
                            const expiredItems = mediaUrls.filter(url => url.startsWith('expired:'));
                            const images = mediaUrls.filter(url =>
                              !url.startsWith('video:') &&
                              !url.startsWith('audio:') &&
                              !url.startsWith('music:') &&
                              !url.startsWith('file:') &&
                              !url.startsWith('sticker:') &&
                              !url.startsWith('expired:')
                            );

                            // Fixed-height grid cells; the image fills its cell
                            // (see the tile render below). Sizing images
                            // directly left shrink-wrapped gaps between tiles.
                            const getTileHeightClass = (count: number, idx: number) => {
                              if (count === 3 && idx === 0) return 'h-36 sm:h-44';
                              if (count === 2) return 'h-28 sm:h-36';
                              return 'h-24 sm:h-28';
                            };

                            const displayImages = images.length > 4 ? images.slice(0, 4) : images;
                            const remainingCount = images.length - 4;

                            return (
                              <div className="mb-2 space-y-2 w-full max-w-full md:max-w-md overflow-hidden">
                                {audioMessages.map((audioData, idx) => {
                                  const audioBody = parseAudioBody(audioData.slice(6));
                                  return (
                                    <VoiceMessagePlayer
                                      key={`audio-${idx}`}
                                      url={audioBody.url}
                                      duration={audioBody.duration}
                                      peaks={audioBody.peaks}
                                      isOwn={message.sender_id === user?.id}
                                    />
                                  );
                                })}

                                {videos.map((url, idx) => {
                                  const videoUrl = url.replace('video:', '');
                                  return (
                                    <ChatVideo
                                      key={`video-${idx}`}
                                      src={videoUrl}
                                      onClick={() => setVideoLightboxUrl(videoUrl)}
                                    />
                                  );
                                })}

                                {images.length === 1 ? (
                                  <div className="group/tile relative inline-block max-w-full">
                                    <ChatImage
                                      src={images[0]}
                                      alt="Shared image 1"
                                      placeholderClassName="h-48 w-full max-w-md"
                                      className="max-w-full max-h-64 rounded-lg cursor-pointer hover:opacity-90 transition-opacity"
                                      onClick={() => {
                                        setLightboxImages(images);
                                        setLightboxIndex(0);
                                      }}
                                    />
                                    {renderGifFavoriteStar(images[0])}
                                  </div>
                                ) : images.length > 1 ? (
                                  <div className="grid grid-cols-2 gap-1 w-full">
                                    {displayImages.map((url, idx) => (
                                      <div
                                        key={idx}
                                        className={`group/tile relative overflow-hidden rounded-lg [&>span]:block [&>span]:h-full ${images.length === 3 && idx === 0 ? 'col-span-2' : ''} ${getTileHeightClass(images.length, idx)}`}
                                      >
                                        <ChatImage
                                          src={url}
                                          alt={`Shared image ${idx + 1}`}
                                          placeholderClassName="h-full w-full"
                                          className="h-full w-full object-cover cursor-pointer hover:opacity-90 transition-opacity"
                                          onClick={() => {
                                            setLightboxImages(images);
                                            setLightboxIndex(idx);
                                          }}
                                        />
                                        {renderGifFavoriteStar(url)}
                                        {images.length > 4 && idx === 3 && remainingCount > 0 && (
                                          <div
                                            className="absolute inset-0 bg-black/60 flex items-center justify-center cursor-pointer"
                                            onClick={() => {
                                              setLightboxImages(images);
                                              setLightboxIndex(3);
                                            }}
                                          >
                                            <span className="text-white text-lg font-semibold">+{remainingCount}</span>
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                ) : null}

                                {musicItems.map((item, idx) => {
                                  const meta = decodeMusic(item);
                                  if (!meta) return null;
                                  return <MessageMusicPlayer key={`music-${idx}`} meta={meta} />;
                                })}

                                {fileItems.map((item, idx) => {
                                  const meta = decodeFile(item);
                                  if (!meta) return null;
                                  return <MessageFileCard key={`file-${idx}`} meta={meta} />;
                                })}

                                {stickerItems.map((item, idx) => {
                                  const meta = decodeSticker(item);
                                  if (!meta) return null;
                                  return (
                                    <SignedChatImage
                                      key={`sticker-${idx}`}
                                      src={meta.url}
                                      alt={`:${meta.name}:`}
                                      title={`:${meta.name}:`}
                                      className="max-h-40 w-auto max-w-[220px] object-contain"
                                      placeholderClassName="max-h-40 w-[220px]"
                                      draggable={false}
                                    />
                                  );
                                })}

                                {expiredItems.map((item, idx) => (
                                  <div
                                    key={`expired-${idx}`}
                                    className="flex items-center gap-2 sm:gap-3 rounded-lg border border-dashed border-border bg-muted/30 px-2 sm:px-3 py-2 max-w-full md:max-w-md overflow-hidden"
                                    title="This attachment is no longer available"
                                  >
                                    <img
                                      src={EXPIRED_ATTACHMENT_IMG}
                                      alt="Attachment expired"
                                      width={40}
                                      height={40}
                                      loading="lazy"
                                      className="h-10 w-10 rounded-md object-cover"
                                    />
                                    <div className="text-xs text-muted-foreground min-w-0">
                                      Attachment expired
                                      <div className="text-[10px] opacity-70">
                                        This attachment is no longer available.
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                          {message.content && !isGifOnlyMessage(message) && renderMessageBody(message)}

                        </div>

                        {message.content && !message.content.startsWith("[[poll:") && (
                          <MessageLinkPreviews content={message.content} />
                        )}

                        {Object.keys(groupedReactions).length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5 max-w-full">
                            {Object.entries(groupedReactions).map(([emoji, data]) => {
                              const reacted = data.userIds.includes(user?.id || "");
                              return (
                                <button
                                  key={emoji}
                                  onClick={() => toggleReaction(message.id, emoji)}
                                  className={`inline-flex items-center justify-center gap-1 min-w-[44px] h-9 sm:h-8 px-2 rounded-lg border text-sm font-medium transition-colors ${
                                    reacted
                                      ? "border-brand bg-brand/[0.10] text-foreground"
                                      : "bg-muted border-border hover:bg-muted/80"
                                  }`}
                                >
                                  {emoji.startsWith(":") && emoji.endsWith(":") && globalEmojiMap[emoji.slice(1, -1)] ? (
                                    <SignedChatImage
                                      src={globalEmojiMap[emoji.slice(1, -1)]}
                                      alt={emoji}
                                      title={emoji}
                                      className="h-5 w-5 object-contain"
                                      placeholderClassName="h-5 w-5"
                                      draggable={false}
                                    />
                                  ) : isSingleEmoji(emoji) ? (
                                    <EmojiImage emoji={emoji} size="reaction" />
                                  ) : (
                                    <span className="text-base leading-none">{emoji}</span>
                                  )}
                                  <span className="text-xs tabular-nums">{data.count}</span>
                                </button>
                              );
                            })}
                            <Popover
                              open={openEmojiPopover === `inline-${message.id}`}
                              onOpenChange={(open) => setOpenEmojiPopover(open ? `inline-${message.id}` : null)}
                            >
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  className="inline-flex items-center justify-center min-w-[44px] h-9 sm:h-8 px-2 rounded-lg border border-border bg-muted hover:bg-muted/80 text-muted-foreground transition-colors"
                                  title="Add reaction"
                                >
                                  <SmilePlus className="h-4 w-4" />
                                </button>
                              </PopoverTrigger>
                              <PopoverContent className="w-auto p-0 border-none" side="top">
                                <EmojiPickerPanel
                                  onSelect={(emoji) => {
                                    toggleReaction(message.id, emoji);
                                    setOpenEmojiPopover(null);
                                  }}
                                />
                              </PopoverContent>
                            </Popover>
                          </div>
                        )}

                        {canThread && message.thread_conversation_id && (
                          <button
                            type="button"
                            onClick={() => setOpenThreadId(message.thread_conversation_id!)}
                            className="mt-1.5 inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-muted/40 px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            {message.thread_reply_count ?? 0} {(message.thread_reply_count ?? 0) === 1 ? "reply" : "replies"}
                          </button>
                        )}
                      </div>

                      {isMobile ? null : (
                      <div className="pointer-events-none absolute -top-3 right-2 z-20 flex items-center gap-0.5 rounded-md border border-border bg-popover p-0.5 opacity-0 shadow-md transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => setReplyingTo(message)}
                          title="Reply"
                        >
                          <Reply className="h-4 w-4" />
                        </Button>
                        {canThread && !message.thread_conversation_id && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7"
                            onClick={() => void openThreadForMessage(message)}
                            title="Create Thread"
                          >
                            <MessageSquare className="h-4 w-4" />
                          </Button>
                        )}
                        <Popover
                          open={openEmojiPopover === message.id}
                          onOpenChange={(open) => setOpenEmojiPopover(open ? message.id : null)}
                        >
                          <PopoverTrigger asChild>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                            >
                              <Smile className="h-4 w-4" />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className="w-auto p-0 border-none" side="top">
                            <EmojiPickerPanel
                              onSelect={(emoji) => {
                                toggleReaction(message.id, emoji);
                                setOpenEmojiPopover(null);
                              }}
                            />
                          </PopoverContent>
                        </Popover>

                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          title="Message options"
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            setActionMenu({
                              x: Math.max(8, rect.right - 240),
                              y: rect.bottom + 4,
                              message,
                            });
                          }}
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </div>
                      )}
                    </div>
                  )}
                </div>
                </div>
              </div>
            );

          }))()}
          {isOtherUserTyping && (
            <div className="flex gap-3">
              <Avatar className="h-8 w-8 flex-shrink-0">
                <AvatarImage src={otherUser?.avatar_url || undefined} />
                <AvatarFallback>{otherUser?.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
              </Avatar>
              <div className="bg-muted rounded-lg px-4 py-2">
                <div className="flex gap-1">
                  <span
                    className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce"
                    style={{ animationDelay: "0ms" }}
                  />
                  <span
                    className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce"
                    style={{ animationDelay: "150ms" }}
                  />
                  <span
                    className="w-2 h-2 bg-muted-foreground rounded-full animate-bounce"
                    style={{ animationDelay: "300ms" }}
                  />
                </div>
              </div>
            </div>
          )}
          <div className="flex-1" />
          <div ref={scrollRef} />
        </div>
        {showScrollButton && (
          <Button
            size="icon"
            variant="secondary"
            className="absolute bottom-4 right-4 rounded-full shadow-lg h-10 w-10 z-10"
            onClick={() => scrollToBottom("smooth")}
          >
            <ArrowDown className="h-5 w-5" />
          </Button>
        )}
      </ScrollArea>
      {isVoiceChannel && activeCall?.channelId !== conversationIdProp && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/15">
            <Volume2 className="h-8 w-8 text-primary" />
          </div>
          <p className="text-lg font-semibold">{channelInfo?.name}</p>
          <p className="text-sm text-muted-foreground">
            {(channelInfo?.voice_occupants?.length || 0)} connected
          </p>
          <Button onClick={() => conversationIdProp && joinVoice(conversationIdProp, channelInfo?.name || "Voice channel")}>
            <Phone className="mr-2 h-4 w-4" /> Join voice
          </Button>
        </div>
      )}

      {activeServerId && timedOutActive && myTimeoutUntil && (
        <div className="mx-3 mb-1 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-600 dark:text-amber-400 sm:mx-4">
          <Clock className="h-4 w-4 flex-shrink-0" />
          <span>
            You are timed out until {new Date(myTimeoutUntil).toLocaleString()}. You can read
            messages but not send new ones.
          </span>
        </div>
      )}

      {isMessageRequest && (
        <div className="mx-3 mb-1 flex items-center gap-3 rounded-lg border border-border bg-muted/50 px-3 py-2.5 sm:mx-4">
          {requestAwaitingMe ? (
            <>
              <p className="flex-1 text-sm text-muted-foreground">
                Accept the request to send a message, view attachments, and use links.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="flex-shrink-0"
                onClick={() => void respondToMessageRequest(false)}
              >
                Decline
              </Button>
              <Button
                type="button"
                size="sm"
                className="flex-shrink-0"
                onClick={() => void respondToMessageRequest(true)}
              >
                Accept DM
              </Button>
            </>
          ) : (
            <p className="flex-1 text-sm text-muted-foreground">
              Message request sent — waiting for them to accept.
            </p>
          )}
        </div>
      )}

      <ChatComposer
        canPost={canPostChat && !isVoiceChannel}
        disabledReason={
          isVoiceChannel
            ? "Voice channels don't have messages."
            : timedOutActive && myTimeoutUntil
            ? `You are timed out until ${new Date(myTimeoutUntil).toLocaleString()}.`
            : slowmoActive
              ? `Slowmode is on. You can send again in ${slowmodeRemaining}s.`
              : isServerChannel && myChannelBits != null && !canSendInChannel
                ? "You do not have permission to send messages in this channel."
                : undefined
        }
        isMobile={isMobile}
        isDM={isDM}
        isGroupConv={isGroupConv}
        isAnnouncements={isAnnouncements}
        conversationIdProp={conversationIdProp}
        messagesTable={messagesTable}
        sending={loading}
        messagesLoading={messagesLoading}
        isEmpty={messages.length === 0}
        showQuickPresets={showQuickPresets}
        otherUser={otherUser}
        messagePlaceholderLabel={
          channelInfo?.name
            ? `#${channelInfo.name}`
            : channel === "global"
              ? "#global-chat"
              : isDM && isGroupConv && groupInfo.name
                ? groupInfo.name
                : isDM && otherUser
                  ? `@${otherUser.display_name || otherUser.username}`
                  : undefined
        }
        value={newMessage}
        onValueChange={setNewMessage}
        onTyping={handleTyping}
        unlimitedChars={unlimitedChars}
        maxChars={MAX_MESSAGE_CHARS}
        onAddFiles={addFilesToPreview}
        mediaPreviews={mediaPreviews}
        onRemovePreview={removePreview}
        replyingTo={replyingTo}
        onCancelReply={() => setReplyingTo(null)}
        voiceRecorder={voiceRecorder}
        gifPickerOpen={gifPickerOpen}
        onGifPickerOpenChange={setGifPickerOpen}
        onGifSelect={handleGifSelect}
        onGifSelectMany={handleGifSelectMany}
        gifSelectionLimit={Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - mediaPreviews.length)}
        onStickerSelect={handleStickerSelect}
        dmMembers={dmMembers}
        mentionRoles={mentionRolesList}
        mentionChannels={mentionChannelList}
        allowEveryoneMentions={canMentionEveryoneInChannel}
        customEmojis={globalEmojiMap}
        onSubmit={sendMessage}
      />

      <CreateThreadDialog
        open={!!threadCreateMessage}
        onOpenChange={(open) => { if (!open) setThreadCreateMessage(null); }}
        message={threadCreateMessage}
        members={dmMembers}
        canCreatePrivate={myChannelBits != null && hasPerm(channelBits, PERMISSIONS.CREATE_PRIVATE_THREADS)}
        onCreated={(threadId, messageId) => {
          setOpenThreadId(threadId);
          setMessages((prev) =>
            prev.map((m) => (m.id === messageId ? { ...m, thread_conversation_id: threadId } : m)),
          );
        }}
      />

      <AlertDialog open={!!deleteMessageId} onOpenChange={() => setDeleteMessageId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete message?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. The message will be permanently deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={deleteMessage}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {openThreadId && (
        <div className="absolute inset-y-0 right-0 z-30 flex w-[420px] max-w-[94%] flex-col border-l border-border bg-background shadow-2xl">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 flex-shrink-0">
            <MessageSquare className="h-4 w-4 text-primary flex-shrink-0" />
            <span className="text-sm font-semibold flex-1 truncate">Thread</span>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setOpenThreadId(null)} aria-label="Close thread">
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex-1 min-h-0">
            <ChatView
              conversationId={openThreadId}
              isActive
              isMobile={isMobile}
              onBack={() => setOpenThreadId(null)}
            />
          </div>
        </div>
      )}

      <MessageActionMenu
        state={actionMenu}
        isOwn={actionMenu?.message.sender_id === user?.id}
        isSuperAdmin={isSuperAdmin || canManageMessagesInChannel}
        canPost={canPost}
        showThreadAction={canThread}
        getBounds={getChatMenuBounds}
        onAction={(action) => {
          if (actionMenu) handleMessageMenuAction(actionMenu.message as Message, action, actionMenu.media);
        }}
        onClose={() => setActionMenu(null)}
      />
      <ForwardMessageDialog
        message={forwardMessage}
        excludeConversationId={conversationId}
        onClose={() => setForwardMessage(null)}
      />
      <ReportMessageDialog
        message={reportMessage}
        messageTable={messagesTable}
        onClose={() => setReportMessage(null)}
      />

      <MediaLightboxes
        lightboxImages={lightboxImages}
        lightboxIndex={lightboxIndex}
        onLightboxIndexChange={setLightboxIndex}
        onCloseImages={() => setLightboxImages([])}
        videoLightboxUrl={videoLightboxUrl}
        onCloseVideo={() => setVideoLightboxUrl(null)}
      />
      <UserProfileDialog
        userId={profileUserId}
        onOpenChange={(open) => !open && setProfileUserId(null)}
      />

      {isDM && isGroupConv && conversationIdProp && (
        <GroupSettingsDialog
          open={groupSettingsOpen}
          onOpenChange={setGroupSettingsOpen}
          conversationId={conversationIdProp}
          initialName={groupInfo.name}
          onChanged={() => {
            void fetchOtherUser();
          }}
          onLeft={() => {
            window.dispatchEvent(
              new CustomEvent("friend-removed", {
                detail: { conversationId: conversationIdProp },
              }),
            );
          }}
        />
      )}

      <MobileActionSheet
        message={mobileActionMessage}
        onClose={() => setMobileActionMessage(null)}
        currentUserId={user?.id}
        canPost={canPost}
        isSuperAdmin={isSuperAdmin || canManageMessagesInChannel}
        supportsPinning={supportsPinning}
        openEmojiPopover={openEmojiPopover}
        onEmojiPopoverChange={setOpenEmojiPopover}
        onReact={(id, emoji) => void toggleReaction(id, emoji)}
        onReply={setReplyingTo}
        onEdit={startEditing}
        onDelete={setDeleteMessageId}
        onForward={setForwardMessage}
        onReport={setReportMessage}
        onPin={(m) => void togglePin(m)}
        onThread={canThread ? (m) => void openThreadForMessage(m) : undefined}
        onSaveMedia={(media) => void saveMediaAttachment(media)}
        onCopyImage={(media) => void copyMediaImage(media)}
      />

      {showSpamWarning && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl text-center">
            <h2 className="text-lg font-semibold mb-2">Take a rest</h2>
            <p className="text-sm text-muted-foreground mb-5">
              You will kill our server by spamming. Please slow down and try again in a moment.
            </p>
            <Button className="w-full" onClick={() => setShowSpamWarning(false)}>
              OK
            </Button>
          </div>
        </div>,
        document.body,
      )}
    </div>

  );
}
