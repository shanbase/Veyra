import { supabase } from "@/integrations/supabase/client";
import { signMessageMedia, collectMediaUrls, prefetchChatUrls } from "@/lib/media/mediaUrl";
import { getCachedMessages, setCachedMessages } from "@/lib/chat/chatCache";
import type { Message, Reaction } from "./types";

// Warm the message cache for a conversation the user is about to open
// (hover/touch on a sidebar row). Runs the same fetch+enrich pipeline as
// fetchConversationMessages and writes the result into chatCache, so the
// chat view hydrates instantly on click instead of waiting on the network.
// Best-effort: any failure is swallowed — the real fetch on open is the
// source of truth.

const PREFETCH_PAGE = 30;
const PREFETCH_TTL_MS = 60_000;
const prefetchedAt = new Map<string, number>();
const inFlight = new Set<string>();

export interface PrefetchOptions {
  userId?: string;
  ownSenderProfile?: Message["sender"];
  showReceipts?: boolean;
}

export function prefetchConversationMessages(
  conversationId: string | null | undefined,
  { userId, ownSenderProfile, showReceipts = true }: PrefetchOptions = {},
): void {
  if (!conversationId || inFlight.has(conversationId)) return;
  const last = prefetchedAt.get(conversationId) || 0;
  if (Date.now() - last < PREFETCH_TTL_MS) return;
  // Don't bother if a fresh cache already exists — opening hydrates from it.
  const cached = getCachedMessages<Message>(conversationId);
  if (cached && cached.length > 0) {
    prefetchedAt.set(conversationId, Date.now());
    return;
  }
  inFlight.add(conversationId);
  prefetchedAt.set(conversationId, Date.now());

  void (async () => {
    try {
      const { data, error } = await (supabase as any)
        .from("messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .limit(PREFETCH_PAGE);
      if (error || !data?.length) return;

      const messageIds = data.map((m: any) => m.id);
      const senderIds = [...new Set(data.map((m: any) => m.sender_id).filter((id: string | null) => id && id !== userId))] as string[];
      const replyToIds = [...new Set(data.map((m: any) => m.reply_to_id).filter(Boolean))] as string[];

      const [reactionsResult, , profileResult, repliedResult] = await Promise.all([
        supabase.from("message_reactions").select("*").in("message_id", messageIds),
        prefetchChatUrls(data.flatMap((m: any) => collectMediaUrls(m.image_url))),
        senderIds.length
          ? supabase.from("profiles").select("id, username, display_name, avatar_url").in("id", senderIds)
          : Promise.resolve({ data: [] }),
        replyToIds.length
          ? (supabase as any).from("messages").select("id, content, sender_id").in("id", replyToIds)
          : Promise.resolve({ data: [] }),
      ]);

      const reactionsMap: Record<string, Reaction[]> = {};
      for (const r of reactionsResult.data || []) {
        (reactionsMap[r.message_id] ||= []).push(r);
      }
      const profilesMap = new Map(((profileResult.data || []) as any[]).map((p) => [p.id, p]));
      const repliedMap = new Map(((repliedResult.data || []) as any[]).map((m) => [m.id, m]));

      const enriched: Message[] = await Promise.all(data.map(async (msg: any) => {
        const sender = msg.sender_id === userId
          ? ownSenderProfile
          : msg.sender_id ? profilesMap.get(msg.sender_id) : undefined;
        const replied = msg.reply_to_id ? repliedMap.get(msg.reply_to_id) : undefined;
        const signedImageUrl = await signMessageMedia(msg.image_url).catch(() => msg.image_url);
        return {
          ...msg,
          image_url: signedImageUrl,
          sender: sender ? { username: sender.username, display_name: sender.display_name, avatar_url: sender.avatar_url } : undefined,
          reactions: reactionsMap[msg.id] || [],
          replied_message: replied ? {
            id: replied.id,
            content: replied.content,
            sender_id: replied.sender_id,
            sender: replied.sender_id === userId ? ownSenderProfile : undefined,
          } : undefined,
          _status: !showReceipts
            ? ("sent" as const)
            : msg.read_at
              ? ("read" as const)
              : msg.delivered_at
                ? ("delivered" as const)
                : ("sent" as const),
        };
      }));

      enriched.reverse(); // ascending, matching the live fetch
      // Re-check: the user may have opened this conversation while we fetched —
      // their fresher state wins and will write the cache itself.
      if (!getCachedMessages<Message>(conversationId)?.length) {
        setCachedMessages(conversationId, enriched);
      }
    } catch {
      // Prefetch is opportunistic — ignore all failures.
    } finally {
      inFlight.delete(conversationId);
    }
  })();
}
