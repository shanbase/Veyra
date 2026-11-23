import { useState, useEffect, useRef, useCallback, useLayoutEffect, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { onMariaDbRealtimeReconnect } from "@/integrations/supabase/mariadb-realtime";
import { apiFetch } from "@/lib/nativeSession";
import { useAuth } from "@/hooks/useAuth";
import { useUserRole } from "@/hooks/useUserRole";
import { usePresence } from "@/hooks/usePresence";
import { useBlockedUsers } from "@/hooks/useBlockedUsers";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { toast } from "@/hooks/use-toast";
import { VoiceMessagePlayer } from "@/components/chat/VoiceMessagePlayer";
import { MessageMarkdown } from "@/components/chat/MessageMarkdown";
import { Textarea } from "@/components/ui/textarea";
import { AutoResizeTextarea } from "./AutoResizeTextarea";
import { VoiceRecordingIndicator } from "@/components/chat/VoiceRecordingIndicator";
import {
  Send, Check, CheckCheck, Clock, MoreHorizontal, Pencil, X,
  Trash2, Smile, ArrowLeft, ImagePlus, ArrowDown, Reply,
  ChevronLeft, ChevronRight, Play, Mic, Pin, Copy, Bell, BellOff, Forward, Hash, Flag, Phone
} from "lucide-react";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { signMessageMedia, encodeFile, decodeFile, encodeMusic, decodeMusic } from "@/lib/mediaUrl";
import { compressImageForUpload } from "@/lib/imageCompress";
import { getCachedMessages, setCachedMessages } from "@/lib/chatCache";
import { parseServerDate, serverDateMs } from "@/lib/dates";
import { exceedsChatUploadSize, chatUploadLimitLabel, type ChatUploadBucket } from "@/lib/uploadLimits";
import { MessageFileCard } from "@/components/chat/MessageFileCard";
import { ChatImage } from "@/components/chat/ChatImage";
import { MessageMusicPlayer } from "@/components/chat/MessageMusicPlayer";
import { FileText, Music, Paperclip } from "lucide-react";
import { UserProfileDialog } from "@/components/profile/UserProfileDialog";
import { markAnnouncementsRead } from "@/lib/announcements";
import { SmilePlus } from "lucide-react";
import { ChatSearch } from "@/components/chat/ChatSearch";
import { messageMentionsMe } from "@/lib/mentions";
import { LazyFullEmojiPicker as EmojiPickerPanel } from "@/components/chat/LazyFullEmojiPicker";
import { MentionAutocomplete, type MentionCandidate } from "@/components/chat/MentionAutocomplete";
import { GifPicker } from "@/components/chat/GifPicker";
import type { GifItem } from "@/lib/giphy";
import { sendGifMessage } from "@/lib/gifSend";
import { PollCard, PollResultCard } from "@/components/chat/PollCard";
import { CreatePollDialog } from "@/components/chat/CreatePollDialog";
import { BarChart3, Users as UsersIcon, Settings as SettingsIcon } from "lucide-react";
import { isStatusActive } from "@/lib/customStatus";
import { GroupAvatar } from "@/components/chat/GroupAvatar";
import { GroupSettingsDialog } from "@/components/chat/GroupSettingsDialog";
import { handleMessageRealtimePayload, handleReactionRealtimePayload } from "./messageRealtime";
import { fetchConversationMessages } from "./messageFetch";
import { reconcileLiveMessage as reconcileLiveMessageState } from "./reconcileMessage";
import { MessageActionMenu, type MessageActionMenuState } from "./MessageActionMenu";
import { ForwardMessageDialog } from "./ForwardMessageDialog";
import { ReportMessageDialog } from "./ReportMessageDialog";
import { useCall } from "@/components/calls/CallProvider";
import { CALLS_ENABLED } from "@/lib/calls";
import { CallLogCard, parseCallLog } from "@/components/chat/CallLogCard";



const EXPIRED_ATTACHMENT_IMG = "/expired-attachment.png";
async function uploadChatMedia(bucket: "chat-images" | "chat-videos" | "chat-voice", path: string, file: Blob) {
  const response = await apiFetch("/api/storage/chat-upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bucket, path, contentType: file.type || "application/octet-stream", size: file.size }) });
  const signed = await response.json() as { mode?: string; path?: string; token?: string; uploadUrl?: string; publicUrl?: string; error?: string };
  if (!response.ok || !signed.publicUrl) throw new Error(signed.error || "Could not prepare the media upload.");
  if (signed.mode === "u3") {
    // Altare U3: plain presigned PUT to S3 — no SDK needed.
    if (!signed.uploadUrl) throw new Error("Could not prepare the media upload.");
    const put = await fetch(signed.uploadUrl, {
      method: "PUT",
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream" },
    });
    if (!put.ok) throw new Error(`Upload failed (${put.status}).`);
    return signed.publicUrl;
  }
  if (!signed.path || !signed.token) throw new Error("Could not prepare the media upload.");
  const { error } = await supabase.storage.from(bucket).uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type || "application/octet-stream", cacheControl: "31536000, immutable" });
  if (error) throw error;
  return signed.publicUrl;
}

// Preloads remote media into the browser cache so swapping a message's
// image_url from local blob: previews to signed https URLs renders instantly
// instead of flashing blank while the network fetch catches up.
function preloadOneMedia(raw: string): Promise<void> {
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
          resolve();
          return;
        }
      }
      if (!url || url.startsWith("blob:") || url.startsWith("data:")) {
        resolve();
        return;
      }
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 2500);
      if (kind === "image") {
        const img = new Image();
        img.onload = done;
        img.onerror = done;
        img.src = url;
      } else if (kind === "video") {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.onloadeddata = done;
        video.onerror = done;
        video.src = url;
      } else if (kind === "audio") {
        const audio = new Audio();
        audio.preload = "metadata";
        audio.onloadedmetadata = done;
        audio.onerror = done;
        audio.src = url;
      } else {
        done();
      }
    } catch {
      resolve();
    }
  });
}

function preloadChatMedia(imageUrlJson: string | null): Promise<void> {
  if (!imageUrlJson) return Promise.resolve();
  let urls: string[] = [];
  try {
    const parsed = JSON.parse(imageUrlJson);
    urls = Array.isArray(parsed) ? parsed : [String(parsed)];
  } catch {
    return Promise.resolve();
  }
  return Promise.all(urls.map((url) => preloadOneMedia(String(url)))).then(() => undefined);
}
export interface Reaction {
  id: string;
  emoji: string;
  user_id: string;
  message_id: string;
}

export interface Message {
  id: string;
  content: string;
  sender_id: string | null;
  created_at: string;
  read_at: string | null;
  delivered_at?: string | null;
  edited_at: string | null;
  image_url: string | null;
  reply_to_id: string | null;
  is_pinned?: boolean;
  is_forwarded?: boolean;
  pinned_at?: string | null;
  pinned_by?: string | null;
  sender?: {
    username: string;
    display_name: string | null;
    avatar_url: string | null;
  };
  reactions?: Reaction[];
  replied_message?: {
    id: string;
    content: string;
    sender_id: string | null;
    sender?: {
      username: string;
      display_name: string | null;
    };
  };
  _status?: "sending" | "sent" | "delivered" | "read";
}

interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  custom_status_text?: string | null;
  custom_status_emoji?: string | null;
  custom_status_expires_at?: string | null;
}

type AttachmentKind = 'image' | 'video' | 'music' | 'file';

interface MediaPreview {
  file: File;
  url: string;
  type: AttachmentKind;
}

function classifyFile(file: File): AttachmentKind {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'music';
  return 'file';
}


interface ChatViewProps {
  conversationId?: string | null;
  onBack?: () => void;
  isMobile?: boolean;
  channel?: "dm" | "global" | "announcements";
  isActive?: boolean;
}

const EMOJI_OPTIONS = ["👍", "❤️", "😂", "😮", "😢", "🔥"];

// Spam brake: this many sends inside the window triggers the blocking notice.
const SPAM_WINDOW_MS = 10_000;
const SPAM_MAX_MESSAGES = 8;
// Max files (images/videos/etc.) attachable to a single message.
const MAX_ATTACHMENTS_PER_MESSAGE = 10;

export function ChatView({ conversationId: conversationIdProp, onBack, isMobile = false, channel = "dm", isActive = true }: ChatViewProps) {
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
  // Channel config — replaces global/announcements components
  const isDM = channel === "dm";
  const isAnnouncements = channel === "announcements";
  const isGlobal = channel === "global";
  const messagesTable: "messages" | "global_messages" | "announcement_messages" =
    isDM ? "messages" : isAnnouncements ? "announcement_messages" : "global_messages";
  const conversationId = isDM ? (conversationIdProp ?? null) : channel; // sentinel id for non-DM
  // Group state — set after we look up the conversation row. Groups disable
  // read receipts (would be misleading with many recipients) and replace the
  // DM header with a group header + settings.
  const [isGroupConv, setIsGroupConv] = useState(false);
  const [groupInfo, setGroupInfo] = useState<{ name: string | null; my_role: "owner" | "admin" | "member" | null }>({ name: null, my_role: null });
  const [groupMembers, setGroupMembers] = useState<Profile[]>([]);
  const [groupSettingsOpen, setGroupSettingsOpen] = useState(false);
  const showReceipts = isDM && !isGroupConv;
  const supportsPinning = isDM || isAnnouncements;
  const canPost = isAnnouncements ? (isAdmin || isSuperAdmin) : true;
  const channelTitle = isGlobal ? "Global Chat" : isAnnouncements ? "Announcements" : null;

  // Mark announcements/global mentions as read when the channel becomes active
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


  // The authenticated user already includes the profile username, so use it
  // immediately instead of waiting for another profile request.
  useEffect(() => {
    if (!user?.id) {
      setMyUsername(null);
      return;
    }
    setMyUsername(ownSenderProfile?.username || null);
  }, [user?.id, ownSenderProfile?.username]);

  // Notification preferences for the desktop tray path — loaded once per user
  // so realtime callbacks don't hit the API per message.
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

  const { typingUsers, setTyping } = usePresence(conversationIdProp ?? null);
  const callContext = useCall();
  const [messages, setMessages] = useState<Message[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState("");
  const [otherUser, setOtherUser] = useState<Profile | null>(null);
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
  const [showQuickPresets, setShowQuickPresets] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  const [deleteMessageId, setDeleteMessageId] = useState<string | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaPreviews, setMediaPreviews] = useState<MediaPreview[]>([]);
  const [gifPickerOpen, setGifPickerOpen] = useState(false);
  
  // Load the current channel's mute state: conversation_members.muted for
  // DMs/groups, profiles.global_muted for Global Chat.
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

  // Desktop (Electron) OS notification for incoming messages. Muted channels
  // are skipped; the main process additionally suppresses alerts while the
  // window is focused. A ref keeps the realtime callback free of stale state.
  const notifyDesktopRef = useRef<(payload: unknown) => void>(() => {});
  notifyDesktopRef.current = (payload: unknown) => {
    const change = payload as { eventType?: string; new?: Message };
    const incoming = change?.new;
    if (change?.eventType !== "INSERT" || !incoming || incoming.sender_id === user?.id) return;
    if (muted) return;
    // Respect the same notification modes the server uses for push: 'off'
    // silences the tray, 'digest' throttles to one alert per cooldown window,
    // and a direct @mention overrides both (mirrors notifyNewMessage).
    const notifyChannel = isDM ? "dm" : isGlobal ? "global" : "announcement";
    const mode = notifPrefs
      ? String(notifPrefs[`${notifyChannel}_mode`] || "off")
      : notifyChannel === "global" ? "off" : "every";
    const mentioned = messageMentionsMe(String(incoming.content || ""), myUsername);
    if (mode === "off" && !mentioned) return;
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
  // Incremented whenever the active conversation changes. In-flight fetches
  // capture the epoch at start and bail before touching state if it moved on,
  // so a slow DM-A request can never merge into DM-B's messages or cache.
  const conversationEpochRef = useRef(0);
  // Tracks the conversation that async work (fetches, realtime callbacks,
  // debounced writes) currently belongs to. Refuses stale writes after a
  // conversation switch. Synced by the effect declared just above the
  // fetch/subscription effect so it is always current before fetches start.
  const activeConversationRef = useRef<string | null>(conversationId);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [isTabVisible, setIsTabVisible] = useState(!document.hidden);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [lightboxImages, setLightboxImages] = useState<string[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  // Polls visible in this channel: messageId -> pollId and resultMessageId -> pollId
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
    const callLog = parseCallLog(msg.content);
    if (callLog) return <CallLogCard payload={callLog} conversationId={isDM ? conversationIdProp : null} senderId={msg.sender_id} />;
    const pollMarker = msg.content.match(/^\[\[poll:([0-9a-f-]{36})\]\]\s*$/i);
    if (pollMarker) return <PollCard pollId={pollMarker[1]} />;
    if (pollByMsgId[msg.id]) return <PollCard pollId={pollByMsgId[msg.id]} />;
    if (resultPollByMsgId[msg.id]) return <PollResultCard pollId={resultPollByMsgId[msg.id]} onJump={(id) => scrollToMessage(id)} />;
    return (
      <MessageMarkdown
        content={msg.content}
        isOwn={false}
        myUsername={myUsername}
        className="text-[13px] sm:text-sm leading-snug whitespace-pre-wrap break-words"
        suffix={suffix}
      />
    );
  };
  const [uploadingVoice, setUploadingVoice] = useState(false);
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
  const [mentionState, setMentionState] = useState<{ start: number; query: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mentionKeyHandlerRef = useRef<((e: KeyboardEvent) => boolean) | null>(null);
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
  // True while the user is parked at the bottom (or just sent a message): new
  // incoming messages then snap the view down. Scrolling up releases the
  // stick; returning to the bottom re-engages it.
  const stickToBottomRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);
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
    // The queries below are async — remember which conversation this fetch
    // belongs to so a switch cannot apply its results to the new one.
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

    // Fetch sender profiles
    const senderIds = [...new Set((data || []).map((m: any) => m.sender_id).filter((id: string | null) => id && id !== user?.id))] as string[];
    const { data: profiles } = senderIds.length > 0
      ? await supabase.from("profiles").select("id, username, display_name, avatar_url").in("id", senderIds)
      : { data: [] };
    const profilesMap = new Map((profiles || []).map((p) => [p.id, p]));

    const pinnedWithSenders = (data || []).map((msg: any) => ({
      ...msg,
      sender: msg.sender_id === user?.id ? ownSenderProfile : msg.sender_id ? profilesMap.get(msg.sender_id) : undefined,
    }));

    // A conversation switch must not let this conversation's pinned messages
    // leak into the new one's header.
    if (activeConversationRef.current !== targetConversation) return;
    setPinnedMessages(pinnedWithSenders as Message[]);
  }, [conversationIdProp, isDM, supportsPinning, messagesTable, user?.id, ownSenderProfile]);

  const togglePin = async (message: Message) => {
    if (!supportsPinning) return;
    const newPinned = !message.is_pinned;
    
    const { error } = await (supabase as any)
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

  const handleVoiceRecordingComplete = useCallback(async (blob: Blob, duration: number) => {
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
    const localJson = JSON.stringify([`audio:${localBlobUrl}:${roundedDuration}`]);

    // Show the voice message instantly with a local blob preview; the remote
    // storage URL replaces it once the upload + insert finish.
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
      // Sending always returns the view to the latest message.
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

    setUploadingVoice(true);
    try {
      const extension = blob.type.includes('webm') ? 'webm' : 'm4a';
      const folder = isDM ? conversationIdProp : channel;
      const fileName = `${user.id}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;

      const publicUrl = await uploadChatMedia("chat-voice", fileName, blob);
      const remoteJson = JSON.stringify([`audio:${publicUrl}:${roundedDuration}`]);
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
            // Keep the local blob preview until the signed remote URL is
            // cached — see dispatchMessage for why this prevents flicker.
            image_url: localJson ?? finalImageUrl,
            reactions: prev[index].reactions || [],
            _status: "sent",
          };
          return next;
        });
        const finalImageUrl = signedJson ?? data.image_url;
        if (localJson && finalImageUrl && finalImageUrl !== localJson) {
          void preloadChatMedia(finalImageUrl).then(() => {
            setMessages((prev) => prev.map((message) =>
              message.id === data.id ? { ...message, image_url: finalImageUrl } : message));
            setTimeout(() => URL.revokeObjectURL(localBlobUrl), 500);
          });
        } else {
          URL.revokeObjectURL(localBlobUrl);
        }
      }
    } catch (error: any) {
      toast({ title: "Error sending voice message", description: error.message, variant: "destructive" });
      removeOptimistic();
    } finally {
      setUploadingVoice(false);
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

  // Sync the active-conversation marker and bump the fetch epoch BEFORE the
  // fetch/subscription effect below runs. fetchMessages captures the epoch
  // synchronously when it is invoked, so this ordering is what lets the new
  // conversation's fetch start with a fresh epoch while requests started
  // under the previous conversation observe the bump and bail via isStale().
  useEffect(() => {
    activeConversationRef.current = conversationId;
    conversationEpochRef.current += 1;
  }, [conversationId]);

  useEffect(() => {
    if (conversationId && isActive) {
      fetchMessages();
      if (isDM) fetchOtherUser();
      if (supportsPinning) fetchPinnedMessages();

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
  }, [conversationId, conversationIdProp, isDM, supportsPinning, messagesTable, showReceipts, user, isActive, ownSenderProfile, reconcileLiveMessage]);

  // Broadcasts missed while the realtime channel was down are not replayed,
  // so resync the visible conversation whenever the channel recovers.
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
    // Only scroll to bottom on first batch of messages for this conversation.
    if ((isInitialLoad.current || becameActive) && messages.length > 0) {
      isInitialLoad.current = false;
      initialScrollSettledRef.current = false;
      userScrolledRef.current = false;
      stickToBottomRef.current = true;

      const viewport = scrollAreaRef.current?.querySelector(
        "[data-radix-scroll-area-viewport]",
      ) as HTMLElement | null;

      // Mark as user-initiated only on real touch/wheel input.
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

  // Stick-to-bottom: whenever the tail message changes (send or receive),
  // snap to the latest — but only while the user hasn't scrolled up into
  // history. useLayoutEffect keeps the pin applied before paint so the jump
  // is never visible as a flash. Returning to the bottom re-engages via
  // handleScroll.
  const lastMessageId = messages.length ? messages[messages.length - 1].id : null;
  useLayoutEffect(() => {
    if (!stickToBottomRef.current || !lastMessageId) return;
    scrollToBottom("instant");
  }, [lastMessageId, scrollToBottom]);

  // Height-pin: media finishing loading, edits, and reaction chips all resize
  // the message list AFTER the tail-scroll above already ran — without this
  // the view silently drifts off the bottom. While stuck, re-pin on any
  // content resize (rAF-throttled so bursts coalesce).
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

  // Track the currently-loaded conversation so async writes (debounced cache
  // persistence, in-flight fetches) can refuse to apply when the conversation
  // has switched underneath them. Defense-in-depth against cross-DM bleed.
  // The ref itself is declared near conversationEpochRef and synced by the
  // effect placed before the fetch/subscription effect above.
  useEffect(() => {
    // Reset state when conversation changes. Hydrate from cache synchronously
    // so the UI never flashes empty while the network fetch is in flight.
    const cached = getCachedMessages<Message>(conversationId);
    setMessages(cached && cached.length > 0 ? cached : []);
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
    // Independent settle guarantee — ensures scroll-up pagination becomes
    // available even if the per-message scroll effect keeps cancelling its
    // own settle timer when new messages arrive in quick succession.
    const settleTimer = setTimeout(() => {
      initialScrollSettledRef.current = true;
    }, 2500);
    return () => {
      clearTimeout(presetTimer);
      clearTimeout(settleTimer);
    };
  }, [conversationId]);

  // Persist the most recent messages to the local cache (debounced) so
  // remounts and conversation switches render instantly without refetching.
  useEffect(() => {
    if (!conversationId) return;
    if (messages.length === 0) return;
    const writeForId = conversationId;
    const snapshot = messages;
    const handle = setTimeout(() => {
      // Guard: never write a snapshot under a key that no longer represents
      // the active conversation. This prevents one DM's messages from
      // leaking into another DM's cache slot.
      if (activeConversationRef.current !== writeForId) return;
      setCachedMessages(writeForId, snapshot);
    }, 400);
    return () => clearTimeout(handle);
  }, [conversationId, messages]);

  // Track tab visibility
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
        if (error) console.warn(`Could not update conversation receipts (${rpc}):`, error.message);
      });
    }, 80);
  }, [isDM, conversationIdProp, user, messages, isTabVisible]);

  useEffect(() => () => {
    if (receiptWriteTimerRef.current) clearTimeout(receiptWriteTimerRef.current);
  }, []);

  // Keep group header in sync when membership / name changes elsewhere.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDM, conversationIdProp, isGroupConv]);

  const fetchOtherUser = async () => {
    if (!conversationId || !user) return;
    // Every await below can outlive the conversation it was started for —
    // refuse to apply header/member state once the user has switched.
    const isCurrent = () => activeConversationRef.current === conversationId;

    // Look up whether this conversation is a group so we can branch the
    // header / mention candidates / read-receipt behavior.
    const { data: conv } = await supabase
      .from("conversations")
      .select("id, is_group, name")
      .eq("id", conversationId)
      .maybeSingle();

    const isGroup = !!conv?.is_group;

    if (isGroup) {
      const { data: rows } = await supabase
        .from("conversation_members")
        .select("user_id, role, joined_at")
        .eq("conversation_id", conversationId)
        .order("joined_at", { ascending: true });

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
      setOtherUser(null);
      // Mention candidates: every other group member
      setDmMembers(
        orderedMembers
          .filter((p) => p.id !== user.id)
          .map((p) => ({
            id: p.id,
            username: p.username,
            display_name: p.display_name ?? null,
            avatar_url: p.avatar_url ?? null,
          })),
      );
      return;
    }

    if (!isCurrent()) return;
    setIsGroupConv(false);
    setGroupMembers([]);
    setGroupInfo({ name: null, my_role: null });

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
  };


  fetchMessagesRef.current = fetchMessages;

  const handleScroll = useCallback(() => {
    const scrollArea = scrollAreaRef.current;
    const scrollViewport = scrollArea?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement | null;

    if (scrollViewport) {
      // Any scroll event that moves us away from the bottom means the
      // initial auto-scroll-to-bottom flurry is over — unlock pagination.
      const distanceFromBottom =
        scrollViewport.scrollHeight - scrollViewport.scrollTop - scrollViewport.clientHeight;
      if (distanceFromBottom > 20) {
        initialScrollSettledRef.current = true;
      }

      // Trigger pagination once the user has actually scrolled up.
      // Use a generous threshold so it fires before the user has to hit the very top,
      // and gate on initialScrollSettledRef (flips true on any real user scroll or
      // after the auto-scroll-to-bottom flurry settles) instead of isInitialLoad,
      // which can be reset by unrelated re-fetches.
      if (
        initialScrollSettledRef.current &&
        !loadingMoreRef.current &&
        hasMore &&
        scrollViewport.scrollTop < 600
      ) {
        void fetchMessagesRef.current?.(true);
      }

      // Check if scrolled up to show jump button
      const isNearBottom = distanceFromBottom < 150;
      setShowScrollButton(!isNearBottom);
      // Track whether new messages should pull the view down. 100px of slack
      // keeps the stick engaged through small layout shifts (media loads).
      stickToBottomRef.current = distanceFromBottom < 100;
    }
  }, [hasMore, conversationId]);

  const lastTypingSentRef = useRef(0);
  const handleTyping = useCallback(() => {
    // DMs and group conversations both have a presence channel; broadcast
    // channels (global/announcements) don't.
    if (!conversationIdProp) return;
    // Throttle the realtime "typing" broadcast so it fires at most once every
    // 1.2s instead of on every keystroke (keeps typing snappy on mobile).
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
  }, [setTyping, conversationIdProp]);

  const dispatchMessage = async (
    contentToSend: string,
    previewsToSend: MediaPreview[],
    replyTarget: Message | null,
  ) => {
    if (!conversationId || !user) return;
    if (!canPost) return;

    // Client-side spam brake: too many sends in a short window locks the
    // composer behind a blocking notice until the user acknowledges it.
    const now = Date.now();
    sendTimestampsRef.current = sendTimestampsRef.current.filter((t) => now - t < SPAM_WINDOW_MS);
    if (sendTimestampsRef.current.length >= SPAM_MAX_MESSAGES) {
      setShowSpamWarning(true);
      return;
    }
    sendTimestampsRef.current.push(now);

    setLoading(true);
    setTyping(false);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);

    setNewMessage("");
    setReplyingTo(null);
    setMediaPreviews([]);

    const tempId = crypto.randomUUID();
    // Media upload and composer state reads below are async — the user may
    // have switched conversations meanwhile. The DB insert still runs (it
    // targets this conversation via the closure), but the optimistic message
    // and its reconciliation marker belong to this conversation's state only.
    const stillActive = activeConversationRef.current === conversationId;

    // Local preview payload: identical wire format to the remote URLs but
    // backed by blob: object URLs, so media renders instantly while the real
    // uploads run in the background.
    const localUrls: string[] = previewsToSend.map((preview) => {
      if (preview.type === "video") return `video:${preview.url}`;
      if (preview.type === "music") {
        return encodeMusic({ url: preview.url, name: preview.file.name, size: preview.file.size });
      }
      if (preview.type === "file") {
        return encodeFile({
          url: preview.url,
          name: preview.file.name,
          size: preview.file.size,
          mime: preview.file.type || "application/octet-stream",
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
      // Sending always returns the view to the latest message.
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

    // Upload any media, then insert. The optimistic message is already visible.
    let imageUrlJson: string | null = null;
    if (previewsToSend.length > 0) {
      setUploadingMedia(true);
      try {
        // Upload attachments in parallel — sequential awaits made multi-file
        // sends take N× as long. Promise.all preserves order.
        const folder = isDM ? conversationIdProp : channel;
        const urls: string[] = await Promise.all(previewsToSend.map(async (preview) => {
          // Compress images to WebP/AVIF before upload to slash egress.
          const fileToUpload =
            preview.type === "image"
              ? await compressImageForUpload(preview.file)
              : preview.file;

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
            return encodeMusic({ url: publicUrl, name: preview.file.name, size: preview.file.size });
          }
          return encodeFile({
            url: publicUrl,
            name: preview.file.name,
            size: preview.file.size,
            mime: preview.file.type || "application/octet-stream",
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

    // Signing is best-effort — never let it block sending the message.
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
        // Realtime may already have merged this message under its real id
        // while keeping the local blob preview — match either shape.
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
          // Keep the local blob preview mounted — the signed remote URLs are
          // swapped in below only after they've been fetched into cache, so
          // media never flashes blank between the two.
          image_url: localImageUrlJson ?? finalImageUrl,
          reactions: prev[index].reactions || [],
          _status: "sent",
        };
        return next;
      });
      const finalImageUrl = optimisticImageUrl ?? data.image_url;
      if (localImageUrlJson && finalImageUrl && finalImageUrl !== localImageUrlJson) {
        void preloadChatMedia(finalImageUrl).then(() => {
          setMessages((prev) => prev.map((message) =>
            message.id === data.id ? { ...message, image_url: finalImageUrl } : message));
          // Let React commit the signed URLs before releasing the blobs.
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
    if (uploadingMedia) return;
    const hasText = newMessage.trim().length > 0;
    const hasMedia = mediaPreviews.length > 0;
    if (!hasText && !hasMedia) return;
    await dispatchMessage(newMessage.trim(), mediaPreviews, replyingTo);
  };

  const handleGifSelect = (gif: GifItem) => {
    setGifPickerOpen(false);
    setMentionState(null);
    if (!conversationId || !user || !canPost) return;
    void sendGifMessage(gif, {
      state: {
        content: newMessage.trim(),
        previews: mediaPreviews,
        reply: replyingTo,
      },
      isBusy: () => uploadingMedia,
      setBusy: setUploadingMedia,
      dispatch: dispatchMessage,
      onError: (error) =>
        toast({
          title: "Could not send GIF",
          description: error instanceof Error ? error.message : "Try again.",
          variant: "destructive",
        }),
      createPreview: (file) => ({
        file,
        url: URL.createObjectURL(file),
        type: "image",
      }),
    });
  };

  const addFilesToPreview = (files: File[]) => {
    if (uploadingMedia) return;
    const validFiles: MediaPreview[] = [];
    for (const file of files) {
      // Reject folders: zero-size with no type, or names ending in /
      if ((file.size === 0 && !file.type) || file.name.endsWith('/')) {
        toast({
          title: "Folders can't be attached",
          description: `Skipped "${file.name}" — only files are allowed.`,
          variant: "destructive",
        });
        continue;
      }
      const kind = classifyFile(file);
      // Non-video attachments (images, music, generic files) land in
      // chat-images; videos go to chat-videos — validate against that bucket's
      // cap, matching the server-side per-bucket limits.
      const bucket: ChatUploadBucket = kind === "video" ? "chat-videos" : "chat-images";
      if (exceedsChatUploadSize(file, bucket)) {
        toast({
          title: `${file.name} is too large`,
          description: `Maximum file size is ${chatUploadLimitLabel(bucket)}.`,
          variant: "destructive",
        });
        continue;
      }
      validFiles.push({
        file,
        url: URL.createObjectURL(file),
        type: kind,
      });
    }
    if (validFiles.length === 0) return;
    setMediaPreviews((prev) => {
      const remaining = MAX_ATTACHMENTS_PER_MESSAGE - prev.length;
      if (remaining <= 0) {
        for (const preview of validFiles) URL.revokeObjectURL(preview.url);
        toast({
          title: "Attachment limit reached",
          description: `You can attach up to ${MAX_ATTACHMENTS_PER_MESSAGE} files per message.`,
          variant: "destructive",
        });
        return prev;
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
      return [...prev, ...accepted];
    });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => !((f.size === 0 && !f.type) || f.name.endsWith('/'))
    );
    if (files.length === 0) return;
    addFilesToPreview(files);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f && !((f.size === 0 && !f.type) || f.name.endsWith('/'))) {
          files.push(f);
        }
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      addFilesToPreview(files);
    }
  };


  const removePreview = (index: number) => {
    if (uploadingMedia) return;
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

  const deleteMessage = async () => {
    if (!deleteMessageId) return;

    const { error } = await (supabase as any).from(messagesTable).delete().eq("id", deleteMessageId);

    if (error) {
      console.error("Error deleting message:", error);
      toast({ title: "Error deleting message", variant: "destructive" });
    } else {
      setMessages((prev) => prev.filter((m) => m.id !== deleteMessageId));
    }
    setDeleteMessageId(null);
  };

  const toggleReaction = async (messageId: string, emoji: string) => {
    if (!user) return;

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

  // Shared dispatcher for the Discord-style message menu (right-click and the
  // hover "…" button both feed into this).
  const handleMessageMenuAction = (menuMessage: Message, action: string) => {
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
        // Opens the always-rendered hover reaction picker (the inline one only
        // exists on messages that already have reactions).
        setOpenEmojiPopover(menuMessage.id);
        break;
      case "delete":
        setDeleteMessageId(menuMessage.id);
        break;
      case "pin":
        void togglePin(menuMessage);
        break;
      case "forward":
        setForwardMessage(menuMessage);
        break;
      case "copyText":
        void navigator.clipboard
          .writeText(menuMessage.content || "")
          .then(() => toast({ title: "Copied to clipboard" }))
          .catch(() => toast({ title: "Copy failed", variant: "destructive" }));
        break;
      case "copyId":
        void navigator.clipboard
          .writeText(menuMessage.id)
          .then(() => toast({ title: "Message ID copied" }))
          .catch(() => toast({ title: "Copy failed", variant: "destructive" }));
        break;
      case "report":
        setReportMessage(menuMessage);
        break;
    }
  };

  // The action menu must stay inside the chat scroll area — clamping to the
  // window would let it slide under the composer on the latest messages.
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
    const current = serverDateMs(messages[index].created_at);
    const previous = serverDateMs(messages[index - 1].created_at);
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

  // Helper to render message content with clickable links
  const renderMessageContent = (content: string, isOwn: boolean) => {
    // URL regex pattern
    const urlPattern = /(https?:\/\/[^\s<]+[^<.,:;"')\]\s])/g;
    
    const parts = content.split(urlPattern);
    
    return parts.map((part, index) => {
      if (urlPattern.test(part)) {
        // Reset the regex lastIndex
        urlPattern.lastIndex = 0;
        return (
          <a
            key={index}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className={`underline underline-offset-2 hover:opacity-80 transition-opacity ${
              isOwn ? 'text-primary-foreground' : 'text-primary'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {part}
          </a>
        );
      }
      return part;
    });
  };

  if (!conversationId) {
    return (
      <div className="flex-1 flex items-center justify-center bg-background">
        <div className="text-center text-muted-foreground">
          <p className="text-lg">Select a conversation to start chatting</p>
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
      <div className="mx-2 mt-2 mb-0 p-2 sm:m-3 sm:mb-0 sm:p-3 rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl shadow-[0_4px_20px_-8px_hsl(var(--foreground)/0.15)] flex items-center gap-2 sm:gap-3 flex-shrink-0">
        {isMobile && onBack && (
          <Button variant="ghost" size="icon" onClick={onBack} className="h-8 w-8 -ml-1 flex-shrink-0">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        )}
        {isDM && isGroupConv ? (
          <button
            type="button"
            onClick={() => setGroupSettingsOpen(true)}
            className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 text-left rounded-md -mx-1 px-1 py-1 hover:bg-muted/50 transition-colors"
            title="Group settings"
          >
            <GroupAvatar
              members={groupMembers.map((m) => ({
                id: m.id,
                username: m.username,
                display_name: m.display_name,
                avatar_url: m.avatar_url,
              }))}
              name={groupInfo.name}
              size="md"
            />
            <div className="flex-1 min-w-0">
              <p className="font-semibold truncate">
                {groupInfo.name && groupInfo.name.trim().length > 0
                  ? groupInfo.name
                  : groupMembers
                      .filter((m) => m.id !== user?.id)
                      .map((m) => m.display_name || m.username)
                      .slice(0, 3)
                      .join(", ") || "Group"}
              </p>
              <p className="text-xs text-muted-foreground flex items-center gap-1">
                <UsersIcon className="h-3 w-3" />
                {groupMembers.length} {groupMembers.length === 1 ? "member" : "members"}
                {(() => {
                  const otherTyping = Array.from(typingUsers).filter((id) => id !== user?.id);
                  if (otherTyping.length === 0) return null;
                  const typer = groupMembers.find((m) => m.id === otherTyping[0]);
                  const name = typer?.display_name || typer?.username || "Someone";
                  return (
                    <span className="ml-2 text-primary animate-pulse">
                      {otherTyping.length > 1 ? "several typing..." : `${name} typing...`}
                    </span>
                  );
                })()}
              </p>
            </div>
            <SettingsIcon className="h-4 w-4 text-muted-foreground flex-shrink-0" />
          </button>
        ) : isDM ? (
          <button
            type="button"
            onClick={() => otherUser && setProfileUserId(otherUser.id)}
            className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 text-left rounded-md -mx-1 px-1 py-1 hover:bg-muted/50 transition-colors"
          >
            <Avatar className="h-8 w-8 sm:h-10 sm:w-10">
              <AvatarImage src={otherUser?.avatar_url || undefined} />
              <AvatarFallback>{otherUser?.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="font-semibold truncate">
                {otherUser?.display_name || otherUser?.username || "Unknown"}
              </p>
              {isOtherUserTyping ? (
                <p className="text-xs text-primary animate-pulse">typing...</p>
              ) : isStatusActive(otherUser) ? (
                <p className="text-xs text-muted-foreground truncate">
                  {otherUser?.custom_status_emoji ? `${otherUser.custom_status_emoji} ` : ""}
                  {otherUser?.custom_status_text}
                </p>
              ) : null}
            </div>
          </button>

        ) : (
          <div className="flex-1 min-w-0">
            <p className="font-semibold truncate">{channelTitle}</p>
          </div>
        )}
        <ChatSearch messages={messages} onJump={scrollToMessage} currentUserId={user?.id} />
        {!isAnnouncements && (isDM || isGlobal) && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void toggleMute()}
            title={muted ? "Unmute notifications" : "Mute notifications"}
          >
            {muted ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          </Button>
        )}
        {CALLS_ENABLED && isDM && conversationIdProp && callContext && (() => {
          const myCall = callContext.activeCall?.conversationId === conversationIdProp;
          const live = callContext.liveCallFor(conversationIdProp);
          const inCallElsewhere = !!callContext.activeCall && !myCall;
          const callTitle = isGroupConv
            ? (groupInfo.name?.trim() || "Group chat")
            : (otherUser?.display_name || otherUser?.username || "Voice call");
          return (
            <Button
              variant="ghost"
              size="icon"
              disabled={myCall || inCallElsewhere}
              title={myCall ? "In call" : live ? `Join call — ${live.title}` : "Start voice call"}
              onClick={() => {
                if (myCall) return;
                const action = live && !inCallElsewhere ? callContext.joinCall(conversationIdProp) : callContext.startCall(conversationIdProp, callTitle);
                void action.catch((error) => {
                  toast({
                    title: "Couldn't start the call",
                    description: error instanceof Error ? error.message : "Voice calls need the self-hosted server (not available on Vercel).",
                    variant: "destructive",
                  });
                });
              }}
            >
              <Phone className={`h-4 w-4 ${live && !myCall ? "text-green-600" : ""}`} />
            </Button>
          );
        })()}
        {(() => {
          const mentionMsgs = messages.filter(
            (m) =>
              m.sender_id !== user?.id &&
              messageMentionsMe(m.content, myUsername),
          );
          if (mentionMsgs.length === 0) return null;
          return (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative"
                  title={`Mentions (${mentionMsgs.length})`}
                >
                  <span className="text-sm font-semibold">@</span>
                  <span className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-destructive ring-2 ring-background" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 p-0">
                <div className="px-3 py-2 border-b text-sm font-semibold flex items-center gap-2">
                  <span className="text-destructive">@</span> Mentions ({mentionMsgs.length})
                </div>
                <div className="p-2 space-y-2 max-h-[60vh] overflow-y-auto">
                  {mentionMsgs.slice().reverse().map((msg) => (
                    <div
                      key={msg.id}
                      className="text-sm bg-muted/50 rounded px-3 py-2 hover:bg-muted transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-medium truncate">
                          {msg.sender?.display_name || msg.sender?.username || "Unknown"}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          onClick={() => scrollToMessage(msg.id)}
                        >
                          Jump
                        </Button>
                      </div>
                      {msg.content ? (
                        <MessageMarkdown
                          content={msg.content}
                          isOwn={false}
                          myUsername={myUsername}
                          className="text-sm whitespace-pre-wrap break-words text-muted-foreground"
                        />
                      ) : (
                        <span className="text-muted-foreground italic">[Media]</span>
                      )}
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          );
        })()}

        {pinnedMessages.length > 0 && (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" title={`Pinned (${pinnedMessages.length})`}>
                <Pin className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
              <div className="px-3 py-2 border-b flex items-center gap-2 text-sm font-semibold">
                <Pin className="h-4 w-4" /> Pinned messages ({pinnedMessages.length})
              </div>
              <div className="p-2 space-y-2 max-h-[60vh] overflow-y-auto">
                {pinnedMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className="text-sm bg-muted/50 rounded px-3 py-2 hover:bg-muted transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-medium text-foreground truncate">
                        {msg.sender?.display_name || msg.sender?.username || "You"}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        onClick={() => scrollToMessage(msg.id)}
                      >
                        Jump
                      </Button>
                    </div>
                    {msg.content ? (
                      <MessageMarkdown
                        content={msg.content}
                        isOwn={false}
                        myUsername={myUsername}
                        className="text-sm whitespace-pre-wrap break-words text-muted-foreground"
                      />

                    ) : (
                      <span className="text-muted-foreground italic">[Media]</span>
                    )}
                  </div>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>



      <ScrollArea className="flex-1 overscroll-contain relative [&>[data-radix-scroll-area-viewport]>div]:!block [&>[data-radix-scroll-area-viewport]>div]:!min-w-0 [&>[data-radix-scroll-area-viewport]>div]:!w-full" ref={scrollAreaRef} onScrollCapture={handleScroll}>
        <div className="px-3 sm:px-4 py-2 sm:p-4 flex flex-col min-h-full w-full min-w-0 max-w-full overflow-x-hidden">
          {loadingMore && (
            <div className="flex justify-center py-2">
              <div className="h-5 w-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            </div>
          )}
          {!hasMore && (
            <div className="text-center text-muted-foreground text-xs py-2">
              {messages.length === 0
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
          {(() => messages.map((message, index) => {
            const isOwn = message.sender_id === user?.id;
            const nextMessage = messages[index + 1];
            const prevMessage = index > 0 ? messages[index - 1] : null;
            const continuesReadChain = message._status === "read"
              && nextMessage?.sender_id === message.sender_id
              && nextMessage._status === "read"
              && serverDateMs(nextMessage.created_at) - serverDateMs(message.created_at) <= 5 * 60 * 1000;

            // Message chaining: consecutive messages from the same sender
            // within 5 minutes collapse into one visual group — only the
            // first shows the avatar/name/timestamp header.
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
              || (index + 1 < messages.length && shouldShowDateLabel(index + 1))
              || !Number.isFinite(nextGap)
              || nextGap < 0
              || nextGap > 5 * 60 * 1000;
            const hoverTime = !isChainStart ? (
              <span className="hidden group-hover:inline text-[10px] text-muted-foreground/60 ml-1.5 whitespace-nowrap align-middle">
                {formatMessageTime(message.created_at)}
              </span>
            ) : null;
            const isEditing = editingMessageId === message.id;
            const groupedReactions = groupReactions(message.reactions || []);

            // In shared rooms, collapse messages from blocked users behind a
            // placeholder (their avatar, name and content stay hidden until
            // explicitly revealed). DMs are unaffected — blocking unfriends.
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
              <div key={message.id} className="relative overflow-hidden">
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
                  className={`relative flex gap-1.5 sm:gap-3 group transition-colors duration-500 rounded-lg px-2 sm:px-3 ${isChainStart ? 'py-1' : 'py-0'} hover:bg-muted/50 items-start overflow-hidden min-w-0 ${
                    messageMentionsMe(message.content, myUsername) && message.sender_id !== user?.id
                      ? "ring-1 ring-destructive/40 bg-destructive/[0.04]"
                      : ""
                  } ${isMobile ? 'select-none [-webkit-touch-callout:none] [touch-action:pan-y]' : ''}`}

                  style={{ willChange: 'transform' }}
                  onContextMenuCapture={(e) => {
                    e.preventDefault();
                    if (isMobile) return;
                    setActionMenu({ x: e.clientX, y: e.clientY, message });
                  }}
                  onTouchStart={(e) => {
                    if (!isMobile) return;
                    const startY = e.touches[0]?.clientY ?? 0;
                    const startX = e.touches[0]?.clientX ?? 0;
                    (e.currentTarget as any).__lpStart = { x: startX, y: startY };
                    longPressFiredRef.current = false;
                    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                    try { window.getSelection()?.removeAllRanges(); } catch { /* selection API unavailable */ }
                    swipeStateRef.current = null;
                    const bg = e.currentTarget.parentElement?.querySelector(`[data-swipe-bg="${message.id}"]`) as HTMLElement | null;
                    if (bg) { bg.style.opacity = '0'; bg.style.transition = ''; }
                    e.currentTarget.style.transform = '';
                    e.currentTarget.style.transition = '';
                    longPressTimerRef.current = setTimeout(() => {
                      longPressFiredRef.current = true;
                      try { (navigator as any).vibrate?.(15); } catch { /* vibration unavailable */ }
                      try { window.getSelection()?.removeAllRanges(); } catch { /* selection API unavailable */ }
                      // The press may have started in a conversation the user
                      // has since left — don't open the action sheet for it.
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
                {messageMentionsMe(message.content, myUsername) && message.sender_id !== user?.id && (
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
                  <div className="w-7 sm:w-8 flex-shrink-0" />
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
                            className="font-semibold text-[13px] sm:text-sm text-foreground truncate max-w-[58vw] sm:max-w-none hover:underline focus:outline-none focus-visible:underline cursor-pointer text-left"
                          >
                            {message.sender?.display_name || message.sender?.username || "Unknown"}
                          </button>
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
                              className="mb-2 p-1.5 sm:p-2 rounded border-l-2 bg-muted/40 border-primary/50 w-full max-w-full text-left hover:bg-muted/60 transition-colors cursor-pointer overflow-hidden"
                            >
                              <p className="text-xs font-medium text-primary">
                                {message.replied_message.sender?.display_name || message.replied_message.sender?.username || "Unknown"}
                              </p>
                              <p className="text-xs truncate text-muted-foreground min-w-0">
                                {message.replied_message.content || "[Image]"}
                              </p>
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
                            const expiredItems = mediaUrls.filter(url => url.startsWith('expired:'));
                            const images = mediaUrls.filter(url =>
                              !url.startsWith('video:') &&
                              !url.startsWith('audio:') &&
                              !url.startsWith('music:') &&
                              !url.startsWith('file:') &&
                              !url.startsWith('expired:')
                            );

                            const getImageGridClass = (count: number) => {
                              if (count === 1) return '';
                              if (count === 2) return 'grid grid-cols-2 gap-1';
                              if (count === 3) return 'grid grid-cols-2 gap-1';
                              return 'grid grid-cols-2 gap-1';
                            };

                            const getImageSizeClass = (count: number, idx: number, isMobileView: boolean) => {
                              if (count === 1) return 'max-w-full max-h-64 rounded-lg';
                              if (count === 2) return `w-full ${isMobileView ? 'h-28' : 'h-32'} object-cover rounded-lg`;
                              if (count === 3 && idx === 0) return `w-full ${isMobileView ? 'h-36' : 'h-40'} object-cover rounded-lg col-span-2`;
                              if (count === 3) return `w-full ${isMobileView ? 'h-24' : 'h-28'} object-cover rounded-lg`;
                              if (count === 4) return `w-full ${isMobileView ? 'h-24' : 'h-28'} object-cover rounded-lg`;
                              if (count > 4 && idx < 3) return `w-full ${isMobileView ? 'h-24' : 'h-28'} object-cover rounded-lg`;
                              if (count > 4 && idx === 3) return `w-full ${isMobileView ? 'h-24' : 'h-28'} object-cover rounded-lg`;
                              return `w-full ${isMobileView ? 'h-24' : 'h-28'} object-cover rounded-lg`;
                            };

                            const displayImages = images.length > 4 ? images.slice(0, 4) : images;
                            const remainingCount = images.length - 4;

                            return (
                              <div className="mb-2 space-y-2 w-full max-w-full md:max-w-md overflow-hidden">
                                {audioMessages.map((audioData, idx) => {
                                  const withoutPrefix = audioData.slice(6);
                                  const lastColonIndex = withoutPrefix.lastIndexOf(':');
                                  const audioUrl = lastColonIndex > 0 ? withoutPrefix.slice(0, lastColonIndex) : withoutPrefix;
                                  const duration = lastColonIndex > 0 ? parseInt(withoutPrefix.slice(lastColonIndex + 1)) : undefined;
                                  return (
                                    <VoiceMessagePlayer
                                      key={`audio-${idx}`}
                                      url={audioUrl}
                                      duration={duration}
                                      isOwn={false}
                                    />
                                  );
                                })}

                                {videos.map((url, idx) => {
                                  const videoUrl = url.replace('video:', '');
                                  return (
                                    <div
                                      key={`video-${idx}`}
                                      className="relative rounded-lg overflow-hidden cursor-pointer max-w-full"
                                      onClick={() => setVideoLightboxUrl(videoUrl)}
                                    >
                                      <video
                                        src={videoUrl}
                                        className="w-full max-w-full max-h-48 rounded-lg object-contain"
                                        muted
                                        playsInline
                                        preload="metadata"
                                      />
                                      <div className="absolute inset-0 flex items-center justify-center bg-black/30 hover:bg-black/20 transition-colors">
                                        <div className="bg-white/90 rounded-full p-3">
                                          <Play className="h-6 w-6 text-black fill-black" />
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}

                                {images.length > 0 && (
                                  <div className={`${getImageGridClass(images.length)} max-w-full overflow-hidden`}>
                                    {displayImages.map((url, idx) => (
                                      <div
                                        key={idx}
                                        className={`relative ${images.length === 3 && idx === 0 ? 'col-span-2' : ''}`}
                                      >
                                        <ChatImage
                                          src={url}
                                          alt={`Shared image ${idx + 1}`}
                                          className={`cursor-pointer hover:opacity-90 transition-opacity ${getImageSizeClass(images.length, idx, isMobile)}`}
                                          onClick={() => {
                                            setLightboxImages(images);
                                            setLightboxIndex(idx);
                                          }}
                                        />
                                        {images.length > 4 && idx === 3 && remainingCount > 0 && (
                                          <div
                                            className="absolute inset-0 bg-black/60 rounded-lg flex items-center justify-center cursor-pointer"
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
                                )}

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

                                {expiredItems.map((item, idx) => (
                                  <div
                                    key={`expired-${idx}`}
                                    className="flex items-center gap-2 sm:gap-3 rounded-lg border border-dashed border-border bg-muted/30 px-2 sm:px-3 py-2 max-w-full md:max-w-md overflow-hidden"
                                    title="This attachment was automatically removed after 14 days"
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
                                        Files are deleted after 14 days.
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                          {message.content && renderMessageBody(message, hoverTime)}
                          {/* Fallback for media-only / poll messages where the
                              markdown suffix can't reach the last text line —
                              pinned to the bottom-right corner of the message. */}
                          {!isChainStart && (!message.content || message.content.startsWith("[[poll:")) && (
                            <span className={`absolute bottom-1 ${isOwn && isChainEnd ? "right-10" : "right-2"} text-[10px] text-muted-foreground/60 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none`}>
                              {formatMessageTime(message.created_at)}
                            </span>
                          )}

                        </div>

                        {Object.keys(groupedReactions).length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-1.5 max-w-full">
                            {Object.entries(groupedReactions).map(([emoji, data]) => {
                              const reacted = data.userIds.includes(user?.id || "");
                              return (
                                <button
                                  key={emoji}
                                  onClick={() => toggleReaction(message.id, emoji)}
                                  className={`inline-flex items-center justify-center gap-1 min-w-[44px] h-8 px-2 rounded-lg border text-sm font-medium transition-colors ${
                                    reacted
                                      ? "border-[#5865f2] text-foreground"
                                      : "bg-muted border-border hover:bg-muted/80"
                                  }`}
                                  style={reacted ? { backgroundColor: "#1a1d41" } : undefined}
                                >
                                  <span className="text-base leading-none">{emoji}</span>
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
                                  className="inline-flex items-center justify-center min-w-[44px] h-8 px-2 rounded-lg border border-border bg-muted hover:bg-muted/80 text-muted-foreground transition-colors"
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
                      </div>

                      {isMobile ? null : (
                      <div className="flex items-center gap-0.5 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => setReplyingTo(message)}
                          disabled={uploadingMedia}
                          title="Reply"
                        >
                          <Reply className="h-4 w-4" />
                        </Button>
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

      <form onSubmit={sendMessage} className="mx-2 mt-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] sm:m-3 sm:mt-0 p-3 rounded-2xl border border-border/60 bg-card/60 backdrop-blur-xl shadow-[0_4px_20px_-8px_hsl(var(--foreground)/0.15)] flex-shrink-0">
        {!canPost ? (
          <div className="text-center text-sm text-muted-foreground py-2">
            Only admins can post in this channel.
          </div>
        ) : null}
        {canPost && replyingTo && (
          <div className="flex items-center gap-2 mb-2 p-2 bg-muted rounded-lg">
            <Reply className="h-4 w-4 text-primary flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-primary">
                Replying to {replyingTo.sender?.display_name || replyingTo.sender?.username || "Unknown"}
              </p>
              <p className="text-xs text-muted-foreground truncate">
                {replyingTo.content || "[Image]"}
              </p>
            </div>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-6 w-6 flex-shrink-0"
              onClick={() => setReplyingTo(null)}
              disabled={uploadingMedia}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        )}
        {!canPost ? null : voiceRecorder.isRecording || uploadingVoice ? (
          <VoiceRecordingIndicator
            isRecording={voiceRecorder.isRecording}
            duration={voiceRecorder.formattedDuration}
            audioLevel={voiceRecorder.audioLevel}
            onCancel={voiceRecorder.cancelRecording}
            onStop={voiceRecorder.stopRecording}
            isUploading={uploadingVoice}
          />
        ) : (
          <div className="flex flex-col gap-1">
            {mediaPreviews.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {mediaPreviews.map((preview, index) => (
                  <div key={index} className="relative flex-shrink-0">
                    {preview.type === "video" ? (
                      <div className="relative w-20 h-20 bg-muted rounded-lg overflow-hidden">
                        <video src={preview.url} className="w-full h-full object-cover" muted />
                        <div className="absolute inset-0 flex items-center justify-center bg-black/30">
                          <Play className="h-5 w-5 text-white" />
                        </div>
                      </div>
                    ) : preview.type === "image" ? (
                      <img
                        src={preview.url}
                        alt={`Attachment ${index + 1}`}
                        className="w-20 h-20 object-cover rounded-lg"
                      />
                    ) : (
                      <div
                        className="w-20 h-20 bg-muted rounded-lg flex flex-col items-center justify-center px-1 text-center"
                        title={preview.file.name}
                      >
                        {preview.type === "music" ? (
                          <Music className="h-6 w-6 text-primary mb-1" />
                        ) : (
                          <FileText className="h-6 w-6 text-primary mb-1" />
                        )}
                        <span className="text-[10px] leading-tight truncate w-full">
                          {preview.file.name}
                        </span>
                      </div>
                    )}
                    <Button
                      type="button"
                      size="icon"
                      variant="destructive"
                      className="absolute -top-1 -right-1 h-5 w-5 rounded-full"
                      onClick={() => removePreview(index)}
                      disabled={uploadingMedia}
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {messages.length === 0 && !loading && showQuickPresets && (
              <div className="flex flex-wrap gap-2 pb-1">
                {[
                  ...(isDM && otherUser
                    ? [`Hey ${otherUser.display_name || otherUser.username}! 👋`]
                    : []),
                  "Hello! How's it going?",
                  "Nice to meet you!",
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNewMessage(preset)}
                    disabled={uploadingMedia}
                    className="text-xs px-3 py-1.5 rounded-full bg-muted hover:bg-muted/70 border border-border transition-colors disabled:opacity-50 disabled:pointer-events-none"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            )}
            <div className="flex gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="*/*"
              multiple
              onChange={handleFileSelect}
              className="hidden"
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingMedia || uploadingVoice}
            >
              {uploadingMedia ? (
                <div className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              ) : (
                <Paperclip className="h-4 w-4" />
              )}
            </Button>
            {canPost && (isMobile ? (
              <Sheet open={gifPickerOpen} onOpenChange={setGifPickerOpen}>
                <SheetTrigger asChild>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    title="Send a GIF"
                    disabled={uploadingMedia || uploadingVoice}
                    className="px-2"
                  >
                    <span className="text-[10px] font-bold tracking-wide">GIF</span>
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side="bottom"
                  className="rounded-t-2xl border-t border-border p-0 pb-[env(safe-area-inset-bottom)]"
                >
                  <GifPicker onSelect={handleGifSelect} className="w-full" />
                </SheetContent>
              </Sheet>
            ) : (
              <Popover open={gifPickerOpen} onOpenChange={setGifPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    title="Send a GIF"
                    disabled={uploadingMedia || uploadingVoice}
                    className="px-2"
                  >
                    <span className="text-[10px] font-bold tracking-wide">GIF</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-auto border-border p-0"
                  side="top"
                  align="start"
                >
                  <GifPicker onSelect={handleGifSelect} />
                </PopoverContent>
              </Popover>
            ))}
            {canPost && !(isDM && !isGroupConv) && (
              <CreatePollDialog
                channel={isDM ? "dm" : isAnnouncements ? "announcement" : "global"}
                conversationId={conversationIdProp}
                messagesTable={messagesTable}
                trigger={
                  <Button type="button" size="icon" variant="ghost" title="Create poll">
                    <BarChart3 className="h-4 w-4" />
                  </Button>
                }
              />
            )}
            <AutoResizeTextarea
              ref={textareaRef}
              placeholder="Type a message..."
              value={newMessage}
              maxRows={23}
              onChange={(e) => {
                const next = unlimitedChars
                  ? e.target.value
                  : e.target.value.slice(0, MAX_MESSAGE_CHARS);
                setNewMessage(next);
                // Detect @mention trigger based on caret position
                const caret = e.target.selectionStart ?? next.length;
                const before = next.slice(0, caret);
                const m = before.match(/(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{0,32})$/);
                if (m) {
                  setMentionState({
                    start: caret - m[1].length - 1, // position of `@`
                    query: m[1],
                  });
                } else {
                  setMentionState(null);
                }
                if (next.trim()) {
                  handleTyping();
                }
              }}
              onKeyUp={(e) => {
                const el = e.currentTarget;
                const caret = el.selectionStart ?? el.value.length;
                const before = el.value.slice(0, caret);
                const m = before.match(/(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{0,32})$/);
                if (m) {
                  setMentionState({ start: caret - m[1].length - 1, query: m[1] });
                } else if (mentionState) {
                  setMentionState(null);
                }
              }}
              onPaste={handlePaste}
              disabled={uploadingMedia}
              onKeyDown={(e) => {
                // Forward keys to mention popover when open
                if (mentionState && mentionKeyHandlerRef.current) {
                  const consumed = mentionKeyHandlerRef.current(e.nativeEvent);
                  if (consumed) return;
                }
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !isMobile &&
                  !(e.nativeEvent as KeyboardEvent).isComposing
                ) {
                  e.preventDefault();
                  (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
                }
              }}
              className="flex-1 min-h-[40px] py-2"
            />
            {mentionState && (
              <MentionAutocomplete
                query={mentionState.query}
                scope={isDM ? "dm" : isAnnouncements ? "announcements" : "global"}
                dmMembers={dmMembers}
                allowEveryone={isAdmin || isSuperAdmin}
                anchorEl={textareaRef.current}
                registerKeyHandler={(h) => {
                  mentionKeyHandlerRef.current = h;
                }}
                onDismiss={() => setMentionState(null)}
                onSelect={(value) => {
                  if (uploadingMedia || !mentionState) return;
                  const start = mentionState.start;
                  const queryLen = mentionState.query.length;
                  const before = newMessage.slice(0, start);
                  const after = newMessage.slice(start + 1 + queryLen);
                  const insert = `@${value} `;
                  const next = before + insert + after;
                  setNewMessage(next);
                  setMentionState(null);
                  // Restore caret right after the inserted mention
                  requestAnimationFrame(() => {
                    const el = textareaRef.current;
                    if (!el) return;
                    const caret = before.length + insert.length;
                    el.focus();
                    el.setSelectionRange(caret, caret);
                  });
                }}
              />
            )}

            {newMessage.trim() || mediaPreviews.length > 0 ? (
              <Button type="submit" size="icon" disabled={loading || uploadingMedia}>
                <Send className="h-4 w-4" />
              </Button>
            ) : (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={voiceRecorder.startRecording}
                disabled={uploadingVoice}
                className="text-primary hover:text-primary hover:bg-primary/10"
              >
                {uploadingVoice ? (
                  <div className="h-4 w-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </Button>
            )}
            </div>
            {!unlimitedChars && (
              <div
                className={`text-[10px] self-end pr-1 tabular-nums ${
                  newMessage.length >= MAX_MESSAGE_CHARS
                    ? "text-destructive"
                    : newMessage.length >= MAX_MESSAGE_CHARS - 100
                    ? "text-amber-500"
                    : "text-muted-foreground"
                }`}
              >
                {newMessage.length}/{MAX_MESSAGE_CHARS}
              </div>
            )}
          </div>
        )}
      </form>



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

      {/* Discord-style message action menu (right-click / hover "…") */}
      <MessageActionMenu
        state={actionMenu}
        isOwn={actionMenu?.message.sender_id === user?.id}
        isSuperAdmin={isSuperAdmin}
        canPost={canPost}
        getBounds={getChatMenuBounds}
        onAction={(action) => {
          if (actionMenu) handleMessageMenuAction(actionMenu.message as Message, action);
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

      {/* Lightbox for viewing images */}
      <Dialog open={lightboxImages.length > 0} onOpenChange={() => setLightboxImages([])}>
        <DialogContent className="max-w-[95vw] max-h-[95vh] p-0 bg-black/95 border-none">
          <div className="relative flex items-center justify-center min-h-[50vh]">
            {/* Close button */}
            <Button
              size="icon"
              variant="ghost"
              className="absolute top-2 right-2 z-10 text-white hover:bg-white/20"
              onClick={() => setLightboxImages([])}
            >
              <X className="h-6 w-6" />
            </Button>

            {/* Image counter */}
            {lightboxImages.length > 1 && (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 text-white/80 text-sm bg-black/50 px-3 py-1 rounded-full">
                {lightboxIndex + 1} / {lightboxImages.length}
              </div>
            )}

            {/* Previous button */}
            {lightboxImages.length > 1 && (
              <Button
                size="icon"
                variant="ghost"
                className="absolute left-2 text-white hover:bg-white/20 h-12 w-12"
                onClick={() => setLightboxIndex((prev) => (prev - 1 + lightboxImages.length) % lightboxImages.length)}
              >
                <ChevronLeft className="h-8 w-8" />
              </Button>
            )}

            {/* Main image */}
            <img
              src={lightboxImages[lightboxIndex]}
              alt={`Image ${lightboxIndex + 1}`}
              className="max-w-full max-h-[85vh] object-contain"
            />

            {/* Next button */}
            {lightboxImages.length > 1 && (
              <Button
                size="icon"
                variant="ghost"
                className="absolute right-2 text-white hover:bg-white/20 h-12 w-12"
                onClick={() => setLightboxIndex((prev) => (prev + 1) % lightboxImages.length)}
              >
                <ChevronRight className="h-8 w-8" />
              </Button>
            )}

            {/* Thumbnail strip */}
            {lightboxImages.length > 1 && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2">
                {lightboxImages.map((url, idx) => (
                  <button
                    key={idx}
                    onClick={() => setLightboxIndex(idx)}
                    className={`w-12 h-12 rounded overflow-hidden border-2 transition-all ${
                      idx === lightboxIndex ? 'border-white scale-110' : 'border-transparent opacity-60 hover:opacity-100'
                    }`}
                  >
                    <img src={url} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Video Lightbox */}
      <Dialog open={!!videoLightboxUrl} onOpenChange={() => setVideoLightboxUrl(null)}>
        <DialogContent className="max-w-[95vw] max-h-[95vh] p-0 bg-black/95 border-none">
          <div className="relative flex items-center justify-center min-h-[50vh]">
            <Button
              size="icon"
              variant="ghost"
              className="absolute top-2 right-2 z-10 text-white hover:bg-white/20"
              onClick={() => setVideoLightboxUrl(null)}
            >
              <X className="h-6 w-6" />
            </Button>
            {videoLightboxUrl && (
              <video
                src={videoLightboxUrl}
                controls
                autoPlay
                className="max-w-full max-h-[85vh] rounded-lg"
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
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
            // Reuse the friend-removed event to clear active conversation in ChatLayout.
            window.dispatchEvent(
              new CustomEvent("friend-removed", {
                detail: { conversationId: conversationIdProp },
              }),
            );
          }}
        />
      )}

      {/* Mobile long-press action sheet */}
      <Sheet open={!!mobileActionMessage} onOpenChange={(open) => !open && setMobileActionMessage(null)}>
        <SheetContent
          side="bottom"
          className="rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] border-t border-border max-h-[80vh]"
        >
          {mobileActionMessage && (() => {
            const m = mobileActionMessage;
            const own = m.sender_id === user?.id;
            const close = () => setMobileActionMessage(null);
            return (
              <div className="flex flex-col">
                {/* Reactions row */}
                <div className="flex justify-around items-center px-3 pt-5 pb-3">
                  {EMOJI_OPTIONS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => {
                        toggleReaction(m.id, emoji);
                        close();
                      }}
                      className="text-2xl rounded-full w-11 h-11 flex items-center justify-center hover:bg-muted active:scale-95 transition-all"
                    >
                      {emoji}
                    </button>
                  ))}
                  <Popover
                    open={openEmojiPopover === `mobile-${m.id}`}
                    onOpenChange={(open) => setOpenEmojiPopover(open ? `mobile-${m.id}` : null)}
                  >
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="text-2xl rounded-full w-11 h-11 flex items-center justify-center hover:bg-muted active:scale-95 transition-all text-muted-foreground"
                        title="More emojis"
                      >
                        <SmilePlus className="h-6 w-6" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0 border-none" side="top">
                      <EmojiPickerPanel
                        onSelect={(emoji) => {
                          toggleReaction(m.id, emoji);
                          setOpenEmojiPopover(null);
                          close();
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                </div>
                <div className="h-px bg-border/60 mx-3" />

                {/* Action list */}
                <div className="flex flex-col py-2">
                  {canPost && (
                    <button
                      type="button"
                      onClick={() => { if (!uploadingMedia) { setReplyingTo(m); close(); } }}
                      disabled={uploadingMedia}
                      className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                    >
                      <Reply className="h-5 w-5 text-muted-foreground" />
                      <span className="text-base">Reply</span>
                    </button>
                  )}
                  {own && m.content && (
                    <button
                      type="button"
                      onClick={() => { startEditing(m); close(); }}
                      className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                    >
                      <Pencil className="h-5 w-5 text-muted-foreground" />
                      <span className="text-base">Edit message</span>
                    </button>
                  )}
                  {(own || isSuperAdmin) && (
                    <button
                      type="button"
                      onClick={() => { setDeleteMessageId(m.id); close(); }}
                      className="flex items-center gap-3 px-5 py-3 text-left text-destructive hover:bg-destructive/10 active:bg-destructive/20 transition-colors"
                    >
                      <Trash2 className="h-5 w-5" />
                      <span className="text-base">Delete message{!own && isSuperAdmin && " (Mod)"}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setForwardMessage(m); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <Forward className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">Forward message</span>
                  </button>
                  {m.content && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(m.content);
                          toast({ title: "Copied to clipboard" });
                        } catch {
                          toast({ title: "Could not copy", variant: "destructive" });
                        }
                        close();
                      }}
                      className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                    >
                      <Copy className="h-5 w-5 text-muted-foreground" />
                      <span className="text-base">Copy text</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(m.id);
                        toast({ title: "Message ID copied" });
                      } catch {
                        toast({ title: "Could not copy", variant: "destructive" });
                      }
                      close();
                    }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <Hash className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">Copy message ID</span>
                  </button>
                  {supportsPinning && (own || isSuperAdmin) && (
                    <button
                      type="button"
                      onClick={() => { togglePin(m); close(); }}
                      className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                    >
                      <Pin className="h-5 w-5 text-muted-foreground" />
                      <span className="text-base">{m.is_pinned ? "Unpin message" : "Pin message"}</span>
                    </button>
                  )}
                  {!own && (
                    <button
                      type="button"
                      onClick={() => { setReportMessage(m); close(); }}
                      className="flex items-center gap-3 px-5 py-3 text-left text-destructive hover:bg-destructive/10 active:bg-destructive/20 transition-colors"
                    >
                      <Flag className="h-5 w-5" />
                      <span className="text-base">Report message</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
        </SheetContent>
      </Sheet>

      {/* Spam brake notice — blocks all interaction until acknowledged. */}
      {showSpamWarning && (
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
        </div>
      )}
    </div>

  );
}
