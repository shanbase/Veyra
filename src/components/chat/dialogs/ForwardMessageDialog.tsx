import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Loader2, Users, User } from "lucide-react";
import type { ActionMenuMessage } from "../messages/MessageActionMenu";
import {
  signChatUrl, encodeMusic, decodeMusic, encodeFile, decodeFile,
  parseStorageUrl, parseBucketStorageUrl,
} from "@/lib/media/mediaUrl";
import { uploadChatMedia, type ChatUploadBucket } from "@/lib/media/uploadChatMedia";
import { parseAudioBody, buildAudioBody } from "@/lib/media/voiceMessage";

interface ForwardTarget {
  id: string;
  label: string;
  avatarUrl?: string | null;
  isGroup: boolean;
}

interface ForwardMessageDialogProps {
  message: (ActionMenuMessage & { image_url?: string | null }) | null;
  excludeConversationId?: string | null;
  onClose: () => void;
}

function isStorageRef(url: string): boolean {
  return Boolean(parseStorageUrl(url) || parseBucketStorageUrl(url));
}

function extFor(url: string, contentType: string, bucket: ChatUploadBucket): string {
  try {
    const ext = new URL(url).pathname.split(".").pop()?.toLowerCase();
    if (ext && /^[a-z0-9]{2,5}$/.test(ext)) return ext;
  } catch { void 0; }
  const byType: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/avif": "avif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mpeg": "mp3",
    "audio/webm": "webm",
    "audio/mp4": "m4a",
  };
  return byType[contentType.split(";")[0].trim()] || (bucket === "chat-videos" ? "mp4" : bucket === "chat-voice" ? "ogg" : "bin");
}

async function rehostStorageUrl(rawUrl: string, userId: string, scope: string, bucket: ChatUploadBucket): Promise<string | null> {
  const signed = await signChatUrl(rawUrl).catch(() => "");
  const response = await fetch(signed || rawUrl);
  if (!response.ok) return null;
  const blob = await response.blob();
  if (!blob.size || blob.size > 25 * 1024 * 1024) return null;
  const ext = extFor(rawUrl, blob.type, bucket);
  const file = new File([blob], `forward-${Date.now()}.${ext}`, { type: blob.type || undefined });
  const path = `${userId}/${scope}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  return uploadChatMedia(bucket, path, file);
}

async function rehostOneRef(item: string, userId: string, scope: string): Promise<string> {
  if (item.startsWith("expired:") || item.startsWith("sticker:")) return item;
  if (item.startsWith("audio:")) {
    const parsed = parseAudioBody(item.slice(6));
    if (!isStorageRef(parsed.url)) return item;
    const url = await rehostStorageUrl(parsed.url, userId, scope, "chat-voice");
    return url ? `audio:${buildAudioBody(url, parsed.duration, parsed.peaks)}` : item;
  }
  if (item.startsWith("video:")) {
    const raw = item.slice(6);
    if (!isStorageRef(raw)) return item;
    const url = await rehostStorageUrl(raw, userId, scope, "chat-videos");
    return url ? `video:${url}` : item;
  }
  if (item.startsWith("music:")) {
    const meta = decodeMusic(item);
    if (!meta || !isStorageRef(meta.url)) return item;
    const url = await rehostStorageUrl(meta.url, userId, scope, "chat-images");
    return url ? encodeMusic({ ...meta, url }) : item;
  }
  if (item.startsWith("file:")) {
    const meta = decodeFile(item);
    if (!meta || !isStorageRef(meta.url)) return item;
    const url = await rehostStorageUrl(meta.url, userId, scope, "chat-images");
    return url ? encodeFile({ ...meta, url }) : item;
  }
  if (!isStorageRef(item)) return item;
  const url = await rehostStorageUrl(item, userId, scope, "chat-images");
  return url || item;
}

// Forwarded storage media is copied into the target conversation's scope —
// verbatim refs point at the origin conversation, which recipients usually
// aren't members of, so their signed URLs 403 forever.
async function rehostForwardMedia(imageUrl: string | null, userId: string, scope: string): Promise<string | null> {
  if (!imageUrl) return imageUrl;
  let items: string[];
  try {
    const parsed = JSON.parse(imageUrl);
    items = Array.isArray(parsed) ? parsed : [imageUrl];
  } catch {
    items = [imageUrl];
  }
  const out: string[] = [];
  for (const item of items) {
    try {
      out.push(await rehostOneRef(item, userId, scope));
    } catch {
      out.push(item);
    }
  }
  return JSON.stringify(out);
}

export function ForwardMessageDialog({
  message,
  excludeConversationId,
  onClose,
}: ForwardMessageDialogProps) {
  const { user } = useAuth();
  const [targets, setTargets] = useState<ForwardTarget[]>([]);
  const [loading, setLoading] = useState(false);
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    let cancelled = false;
    setLoading(true);
    setTargets([]);
    void (async () => {
      try {
        const [dms, groups] = await Promise.all([
          supabase.rpc("get_user_dm_list"),
          supabase.rpc("get_user_group_list"),
        ]);
        if (cancelled) return;
        const dmTargets: ForwardTarget[] = (dms.data || [])
          .filter((row: any) => row.conversation_id !== excludeConversationId)
          .map((row: any) => ({
            id: row.conversation_id,
            label: row.other_display_name || row.other_username || "Chat",
            avatarUrl: row.other_avatar_url ?? null,
            isGroup: false,
          }));
        const groupTargets: ForwardTarget[] = (groups.data || [])
          .filter((row: any) => row.conversation_id !== excludeConversationId)
          .map((row: any) => ({
            id: row.conversation_id,
            label: row.name || "Group chat",
            avatarUrl: null,
            isGroup: true,
          }));
        setTargets([...dmTargets, ...groupTargets]);
      } catch (error) {
        console.error("Error loading forward targets:", error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [message, excludeConversationId]);

  const forward = async (target: ForwardTarget) => {
    if (!user || !message || sendingId) return;
    setSendingId(target.id);
    let imageUrl = message.image_url ?? null;
    try {
      const { data: raw } = await supabase
        .from("messages")
        .select("image_url")
        .eq("id", message.id)
        .maybeSingle();
      if (raw?.image_url) imageUrl = raw.image_url;
    } catch { void 0; }
    imageUrl = await rehostForwardMedia(imageUrl, user.id, target.id).catch(() => imageUrl);
    const { error } = await supabase.from("messages").insert({
      id: crypto.randomUUID(),
      sender_id: user.id,
      conversation_id: target.id,
      content: message.content ?? "",
      image_url: imageUrl,
      reply_to_id: null,
      is_forwarded: true,
    });
    setSendingId(null);
    if (error) {
      toast({ title: "Forward failed", description: "Could not send the message.", variant: "destructive" });
      return;
    }
    toast({ title: "Message forwarded", description: `Sent to ${target.label}.` });
    onClose();
  };

  return (
    <Dialog open={!!message} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Forward message</DialogTitle>
          <DialogDescription>Choose a chat to send this message to.</DialogDescription>
        </DialogHeader>
        <div className="max-h-80 overflow-y-auto -mx-2 px-2">
          {loading && (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          )}
          {!loading && targets.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">No chats available.</p>
          )}
          {!loading && targets.map((target) => (
            <button
              key={target.id}
              type="button"
              disabled={sendingId !== null}
              onClick={() => void forward(target)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Avatar className="h-9 w-9">
                <AvatarImage src={target.avatarUrl || undefined} />
                <AvatarFallback>
                  {target.isGroup
                    ? <Users className="h-4 w-4" />
                    : <User className="h-4 w-4" />}
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{target.label}</span>
              {sendingId === target.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </button>
          ))}
        </div>
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>Cancel</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
