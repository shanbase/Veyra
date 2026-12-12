import {
  Sheet,
  SheetContent,
} from "@/components/ui/sheet";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { LazyFullEmojiPicker as EmojiPickerPanel } from "@/components/chat/composer/LazyFullEmojiPicker";
import {
  Copy, Download, Flag, Forward, Hash, Image as ImageIcon, MessageSquare, Pencil, Pin, Reply, SmilePlus, Trash2,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { EMOJI_OPTIONS } from "@/lib/chat/emojiOptions";
import { firstSavableMedia, type SavableMedia } from "@/lib/media/mediaUrl";
import { isGifOnlyMessage, resolveGifCopyUrl } from "@/lib/chat/linkPreviews";
import type { Message } from "./messages/types";

interface MobileActionSheetProps {
  message: Message | null;
  onClose: () => void;
  currentUserId?: string;
  canPost: boolean;
  isSuperAdmin: boolean;
  supportsPinning: boolean;
  openEmojiPopover: string | null;
  onEmojiPopoverChange: (value: string | null) => void;
  onReact: (messageId: string, emoji: string) => void;
  onReply: (message: Message) => void;
  onEdit: (message: Message) => void;
  onDelete: (messageId: string) => void;
  onForward: (message: Message) => void;
  onReport: (message: Message) => void;
  onPin: (message: Message) => void;
  onThread?: (message: Message) => void;
  onSaveMedia?: (media: SavableMedia) => void;
  onCopyImage?: (media: SavableMedia) => void;
}

export function MobileActionSheet({
  message,
  onClose,
  currentUserId,
  canPost,
  isSuperAdmin,
  supportsPinning,
  openEmojiPopover,
  onEmojiPopoverChange,
  onReact,
  onReply,
  onEdit,
  onDelete,
  onForward,
  onReport,
  onPin,
  onThread,
  onSaveMedia,
  onCopyImage,
}: MobileActionSheetProps) {
  return (
    <Sheet open={!!message} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        className="flex flex-col overflow-hidden rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] border-t border-border max-h-[80vh]"
      >
        {message && (() => {
          const m = message;
          const own = m.sender_id === currentUserId;
          const close = onClose;
          const savableMedia = firstSavableMedia(m.image_url);
          const gifOnly = isGifOnlyMessage(m);
          return (
            <div className="flex min-h-0 flex-col">
              <div className="flex shrink-0 justify-around items-center px-3 pt-5 pb-3">
                {EMOJI_OPTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onReact(m.id, emoji);
                      close();
                    }}
                    className="text-2xl rounded-full w-11 h-11 flex items-center justify-center hover:bg-muted active:scale-95 transition-all"
                  >
                    {emoji}
                  </button>
                ))}
                <Popover
                  open={openEmojiPopover === `mobile-${m.id}`}
                  onOpenChange={(open) => onEmojiPopoverChange(open ? `mobile-${m.id}` : null)}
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
                        onReact(m.id, emoji);
                        onEmojiPopoverChange(null);
                        close();
                      }}
                    />
                  </PopoverContent>
                </Popover>
              </div>
              <div className="h-px shrink-0 bg-border/60 mx-3" />

              <div className="flex min-h-0 flex-col overflow-y-auto py-2">
                {savableMedia && onSaveMedia && (
                  <button
                    type="button"
                    onClick={() => { onSaveMedia(savableMedia); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <Download className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">Save</span>
                  </button>
                )}
                {savableMedia?.kind === "image" && onCopyImage && (
                  <button
                    type="button"
                    onClick={() => { onCopyImage(savableMedia); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <ImageIcon className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">Copy image</span>
                  </button>
                )}
                {canPost && (
                  <button
                    type="button"
                    onClick={() => { onReply(m); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <Reply className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">Reply</span>
                  </button>
                )}
                {onThread && (
                  <button
                    type="button"
                    onClick={() => { onThread(m); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <MessageSquare className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">{m.thread_conversation_id ? "View thread" : "Create thread"}</span>
                  </button>
                )}
                {own && m.content && (
                  <button
                    type="button"
                    onClick={() => { onEdit(m); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <Pencil className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">Edit message</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { onForward(m); close(); }}
                  className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                >
                  <Forward className="h-5 w-5 text-muted-foreground" />
                  <span className="text-base">Forward message</span>
                </button>
                {(m.content || gifOnly) && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const gifUrl = await resolveGifCopyUrl(m).catch(() => null);
                        await navigator.clipboard.writeText(gifUrl || m.content || "");
                        toast({ title: gifUrl ? "GIF link copied" : "Copied to clipboard" });
                      } catch {
                        toast({ title: "Could not copy", variant: "destructive" });
                      }
                      close();
                    }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <Copy className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">{gifOnly ? "Copy GIF link" : "Copy text"}</span>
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
                    onClick={() => { onPin(m); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left hover:bg-muted active:bg-muted/80 transition-colors"
                  >
                    <Pin className="h-5 w-5 text-muted-foreground" />
                    <span className="text-base">{m.is_pinned ? "Unpin message" : "Pin message"}</span>
                  </button>
                )}
                {(own || isSuperAdmin) && (
                  <button
                    type="button"
                    onClick={() => { onDelete(m.id); close(); }}
                    className="flex items-center gap-3 px-5 py-3 text-left text-destructive hover:bg-destructive/10 active:bg-destructive/20 transition-colors"
                  >
                    <Trash2 className="h-5 w-5" />
                    <span className="text-base">Delete message{!own && isSuperAdmin && " (Mod)"}</span>
                  </button>
                )}
                {!own && (
                  <button
                    type="button"
                    onClick={() => { onReport(m); close(); }}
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
  );
}
