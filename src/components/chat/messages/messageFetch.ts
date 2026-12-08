import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { signMessageMedia, collectMediaUrls, prefetchChatUrls } from "@/lib/media/mediaUrl";
import { mergeMessagePage, prependOlderMessages } from "@/lib/chat/messageMerge";
import type { Message, Reaction } from "./types";

const MESSAGES_PER_PAGE = 30;

interface FetchedProfile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface MessageFetchDeps {
  conversationId: string | null;
  conversationEpochRef: MutableRefObject<number>;
  activeConversationRef: MutableRefObject<string | null>;
  isDM: boolean;
  messagesTable: "messages" | "global_messages" | "announcement_messages";
  conversationIdProp: string | null | undefined;
  userId: string | undefined;
  ownSenderProfile: Message["sender"];
  showReceipts: boolean;
  hasMore: boolean;
  messagesRef: MutableRefObject<Message[]>;
  setMessages: Dispatch<SetStateAction<Message[]>>;
  setHasMore: Dispatch<SetStateAction<boolean>>;
  setLoadingMore: Dispatch<SetStateAction<boolean>>;
  loadingMoreRef: MutableRefObject<boolean>;
  isInitialLoad: MutableRefObject<boolean>;
  initialScrollSettledRef: MutableRefObject<boolean>;
  userScrolledRef: MutableRefObject<boolean>;
  scrollAreaRef: MutableRefObject<HTMLElement | null>;
  fetchReactions: (messageIds: string[]) => Promise<Record<string, Reaction[]>>;
  supabase: { from: (table: string) => any };
}

export async function fetchConversationMessages(
  loadMore: boolean,
  deps: MessageFetchDeps,
): Promise<void> {
  const {
    conversationId,
    conversationEpochRef,
    activeConversationRef,
    isDM,
    messagesTable,
    conversationIdProp,
    userId,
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
  } = deps;

  if (!conversationId) return;
  const epoch = conversationEpochRef.current;
  const isStale = () => epoch !== conversationEpochRef.current || activeConversationRef.current !== conversationId;

  if (loadMore) {
    if (loadingMoreRef.current || !hasMore || messagesRef.current.length === 0) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
  }

  const currentMessages = messagesRef.current;
  const oldestMessage = loadMore && currentMessages.length > 0 ? currentMessages[0] : null;

  let query: any = (supabase as any)
    .from(messagesTable)
    .select("*")
    .order("created_at", { ascending: false })
    .limit(MESSAGES_PER_PAGE);
  if (isDM) query = query.eq("conversation_id", conversationIdProp);

  if (oldestMessage) {
    query = query.lt("created_at", oldestMessage.created_at);
  }

  const { data, error } = await query;

  if (isStale()) return;

  if (error) {
    console.error("Error fetching messages:", error);
    setLoadingMore(false);
    loadingMoreRef.current = false;
    return;
  }

  const messageIds = (data || []).map((m: any) => m.id);
  const senderIds = [...new Set((data || []).map((m: any) => m.sender_id).filter((id: string | null) => id && id !== userId))] as string[];
  const replyToIds = [...new Set((data || []).map((m: any) => m.reply_to_id).filter(Boolean))] as string[];

  let messagesWithSenders: Message[] = [];
  try {
  const [reactionsMap, , profileResult, repliedResult] = await Promise.all([
    fetchReactions(messageIds),
    prefetchChatUrls((data || []).flatMap((m: any) => collectMediaUrls(m.image_url))),
    senderIds.length > 0
      ? supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .in("id", senderIds)
      : Promise.resolve({ data: [] }),
    replyToIds.length > 0
      ? (supabase as any)
        .from(messagesTable)
        .select("id, content, sender_id")
        .in("id", replyToIds)
      : Promise.resolve({ data: [] }),
  ]);
  const profiles = profileResult.data;
  const profilesMap = new Map((profiles || []).map((p) => [p.id, p]));
  const repliedMessages = repliedResult.data;

  const replySenderIds = [...new Set(((repliedMessages || []) as any[]).map((m: any) => m.sender_id).filter((id: string | null) => id && id !== userId))] as string[];
  const { data: replyProfiles } = replySenderIds.length > 0
    ? await supabase
        .from("profiles")
        .select("id, username, display_name")
        .in("id", replySenderIds)
    : { data: [] };

  const replyProfilesMap = new Map((replyProfiles || []).map((p) => [p.id, p]));
  const repliedMessagesMap = new Map(((repliedMessages || []) as any[]).map((m: any) => {
    const sender = m.sender_id ? replyProfilesMap.get(m.sender_id) : undefined;
    return [m.id, { ...m, sender }];
  }));

  messagesWithSenders = await Promise.all((data || []).map(async (msg: any) => {
    const sender = msg.sender_id === userId ? ownSenderProfile : msg.sender_id ? profilesMap.get(msg.sender_id) : undefined;
    const repliedMessage = msg.reply_to_id ? repliedMessagesMap.get(msg.reply_to_id) : undefined;
    const signedImageUrl = await signMessageMedia(msg.image_url).catch(() => msg.image_url);
    return {
      ...msg,
      image_url: signedImageUrl,
      sender: sender ? { username: sender.username, display_name: sender.display_name, avatar_url: sender.avatar_url } : undefined,
      reactions: reactionsMap[msg.id] || [],
      replied_message: repliedMessage ? {
        ...repliedMessage,
        sender: repliedMessage.sender_id === userId ? ownSenderProfile : repliedMessage.sender,
      } : undefined,
      _status: !showReceipts
        ? ("sent" as const)
        : msg.read_at
          ? ("read" as const)
          : (msg as any).delivered_at
            ? ("delivered" as const)
            : ("sent" as const),
    };
  }));
  messagesWithSenders.reverse();
  } catch (enrichError) {
    console.error("Error enriching messages:", enrichError);
    const fallbackSenderIds = [...new Set((data || []).map((m: any) => m.sender_id).filter((id: string | null) => id && id !== userId))] as string[];
    let fallbackProfiles: FetchedProfile[] = [];
    if (fallbackSenderIds.length) {
      try {
        const { data: rows } = await supabase
          .from("profiles")
          .select("id, username, display_name, avatar_url")
          .in("id", fallbackSenderIds);
        fallbackProfiles = (rows as FetchedProfile[]) || [];
      } catch { void 0; }
    }
    const fallbackProfilesMap = new Map(fallbackProfiles.map((p) => [p.id, p]));
    messagesWithSenders = await Promise.all(((data || []) as any[]).slice().reverse().map(async (msg: any) => {
      const sender = msg.sender_id === userId ? ownSenderProfile : msg.sender_id ? fallbackProfilesMap.get(msg.sender_id) : undefined;
      const signedImageUrl = await signMessageMedia(msg.image_url).catch(() => msg.image_url);
      return {
        ...msg,
        image_url: signedImageUrl,
        sender: sender ? { username: sender.username, display_name: sender.display_name, avatar_url: sender.avatar_url } : undefined,
        reactions: [],
        replied_message: undefined,
        _status: !showReceipts
          ? ("sent" as const)
          : msg.read_at
            ? ("read" as const)
            : (msg as any).delivered_at
              ? ("delivered" as const)
              : ("sent" as const),
      } as Message;
    }));
  }

  if (isStale()) return;

  setHasMore((data || []).length === MESSAGES_PER_PAGE);

  if (loadMore) {
    const scrollArea = scrollAreaRef.current;
    const scrollViewport = scrollArea?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement | null;
    const previousScrollHeight = scrollViewport?.scrollHeight || 0;
    const previousScrollTop = scrollViewport?.scrollTop || 0;

    setMessages((prev) => {
      if (isStale()) return prev;
      return prependOlderMessages(prev, messagesWithSenders);
    });

    requestAnimationFrame(() => {
      if (isStale() || !scrollViewport) return;
      const newScrollHeight = scrollViewport.scrollHeight;
      scrollViewport.scrollTop = previousScrollTop + (newScrollHeight - previousScrollHeight);
    });
    setLoadingMore(false);
    loadingMoreRef.current = false;
  } else {
    isInitialLoad.current = true;
    initialScrollSettledRef.current = false;
    userScrolledRef.current = false;
    setMessages((prev) => {
      if (isStale()) return prev;
      return mergeMessagePage(prev, messagesWithSenders);
    });
  }
}
