import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import {
  SendHorizontal, X, Reply, Play, Music, FileText, Mic, BarChart3, Smile, Plus,
} from "lucide-react";
import type { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { AutoResizeTextarea } from "./AutoResizeTextarea";
import { ComposerEmojiPreview } from "./ComposerEmojiPreview";
import { VoiceRecordingIndicator } from "./VoiceRecordingIndicator";
import { MentionAutocomplete, type MentionCandidate, type MentionChannelCandidate, type MentionRoleCandidate } from "./MentionAutocomplete";
import { EmojiAutocomplete } from "./EmojiAutocomplete";
import { LazyExpressionPicker } from "./LazyFullEmojiPicker";
import { GifPicker } from "./GifPicker";
import type { GifItem } from "@/lib/media/giphy";
import type { ServerSticker } from "@/lib/chat/servers";
import { CreatePollDialog } from "@/components/chat/dialogs/CreatePollDialog";
import type { Message, Profile } from "../messages/types";
import type { MediaPreview } from "./attachments";
import { pastedFileWithName } from "./attachments";

interface ChatComposerProps {
  canPost: boolean;
  disabledReason?: string;
  isMobile: boolean;
  isDM: boolean;
  isGroupConv: boolean;
  isAnnouncements: boolean;
  conversationIdProp?: string | null;
  messagesTable: "messages" | "global_messages" | "announcement_messages";
  sending: boolean;
  messagesLoading: boolean;
  isEmpty: boolean;
  showQuickPresets: boolean;
  otherUser: Profile | null;
  messagePlaceholderLabel?: string;
  value: string;
  onValueChange: (value: string) => void;
  onTyping: () => void;
  unlimitedChars: boolean;
  maxChars: number;
  onAddFiles: (files: File[]) => void;
  mediaPreviews: MediaPreview[];
  onRemovePreview: (index: number) => void;
  replyingTo: Message | null;
  onCancelReply: () => void;
  voiceRecorder: ReturnType<typeof useVoiceRecorder>;
  gifPickerOpen: boolean;
  onGifPickerOpenChange: (open: boolean) => void;
  onGifSelect: (gif: GifItem) => void;
  onGifSelectMany?: (gifs: GifItem[]) => void;
  gifSelectionLimit?: number;
  onStickerSelect?: (sticker: ServerSticker) => void;
  dmMembers: MentionCandidate[];
  mentionRoles?: MentionRoleCandidate[];
  mentionChannels?: MentionChannelCandidate[];
  allowEveryoneMentions: boolean;
  customEmojis?: Record<string, string>;
  onSubmit: (e: React.FormEvent) => void;
}

const MENTION_RE = /(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{0,32})$/;
const CHANNEL_RE = /(?:^|[^A-Za-z0-9_])#([A-Za-z0-9_-]{0,100})$/;
const EMOJI_RE = /(?:^|\s):([a-z0-9_]{2,32})$/;

export function ChatComposer({
  canPost,
  disabledReason,
  isMobile,
  isDM,
  isGroupConv,
  isAnnouncements,
  conversationIdProp,
  messagesTable,
  sending,
  messagesLoading,
  isEmpty,
  showQuickPresets,
  otherUser,
  messagePlaceholderLabel,
  value,
  onValueChange,
  onTyping,
  unlimitedChars,
  maxChars,
  onAddFiles,
  mediaPreviews,
  onRemovePreview,
  replyingTo,
  onCancelReply,
  voiceRecorder,
  gifPickerOpen,
  onGifPickerOpenChange,
  onGifSelect,
  onGifSelectMany,
  gifSelectionLimit,
  onStickerSelect,
  dmMembers,
  mentionRoles = [],
  mentionChannels = [],
  allowEveryoneMentions,
  customEmojis,
  onSubmit,
}: ChatComposerProps) {
  const [mentionState, setMentionState] = useState<{ start: number; query: string; kind: "mention" | "channel" } | null>(null);
  const [emojiState, setEmojiState] = useState<{ start: number; query: string } | null>(null);
  const [expressionOpen, setExpressionOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const mentionKeyHandlerRef = useRef<((e: KeyboardEvent) => boolean) | null>(null);
  const emojiKeyHandlerRef = useRef<((e: KeyboardEvent) => boolean) | null>(null);

  const syncMirrorScroll = () => {
    const ta = textareaRef.current;
    const mirror = mirrorRef.current;
    if (!ta || !mirror) return;
    mirror.scrollTop = ta.scrollTop;
    mirror.scrollLeft = ta.scrollLeft;
  };

  const detectTriggers = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const cm = before.match(CHANNEL_RE);
    if (cm && mentionChannels.length > 0) {
      setMentionState({ start: caret - cm[1].length - 1, query: cm[1], kind: "channel" });
      setEmojiState(null);
      return;
    }
    const mm = before.match(MENTION_RE);
    if (mm) {
      setMentionState({ start: caret - mm[1].length - 1, query: mm[1], kind: "mention" });
      setEmojiState(null);
      return;
    }
    setMentionState(null);
    const em = before.match(EMOJI_RE);
    if (em) {
      setEmojiState({ start: caret - em[1].length - 1, query: em[1] });
    } else {
      setEmojiState(null);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => !((f.size === 0 && !f.type) || f.name.endsWith('/'))
    );
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (files.length === 0) return;
    onAddFiles(files);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f && !((f.size === 0 && !f.type) || f.name.endsWith('/'))) {
          files.push(pastedFileWithName(f));
        }
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      onAddFiles(files);
    }
  };

  const mentionScope = isDM ? "dm" : isAnnouncements ? "announcements" : "global";
  const pollChannel = isDM ? "dm" : isAnnouncements ? "announcement" : "global";

  useEffect(() => {
    if (!value) {
      setMentionState(null);
      setEmojiState(null);
    }
  }, [value]);

  const insertAtCaret = (insert: string, replaceFrom?: number, replaceLen?: number) => {
    const el = textareaRef.current;
    if (!el) {
      onValueChange(value + insert);
      return;
    }
    const start = replaceFrom ?? (el.selectionStart ?? value.length);
    const len = replaceLen ?? 0;
    const next = value.slice(0, start) + insert + value.slice(start + len);
    onValueChange(next);
    requestAnimationFrame(() => {
      el.focus();
      const caret = start + insert.length;
      el.setSelectionRange(caret, caret);
    });
  };

  const placeholder = messagePlaceholderLabel
    ? `Message ${messagePlaceholderLabel}`
    : isAnnouncements
      ? "Message #announcements"
      : "Message";

  return (
    <form onSubmit={onSubmit} className="mx-2 mt-2 mb-[max(0.5rem,env(safe-area-inset-bottom))] sm:m-3 sm:mt-0 flex-shrink-0">
      {!canPost ? (
        <div className="text-center text-sm text-muted-foreground py-2">
          {disabledReason || "Only admins can post in this channel."}
        </div>
      ) : null}
      {canPost && replyingTo && (
        <div className="-mb-1 flex items-center gap-2 rounded-t-xl bg-brand/[0.08] border-t border-b border-brand/20 px-3 py-2.5">
          <Reply className="h-4 w-4 flex-shrink-0 text-brand" />
          <p className="min-w-0 flex-1 truncate text-xs text-foreground/90">
            <span className="font-medium text-foreground">
              Replying to {replyingTo.sender?.display_name || replyingTo.sender?.username || "Unknown"}
            </span>
            {replyingTo.content ? <span> — {replyingTo.content}</span> : null}
          </p>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-6 w-6 flex-shrink-0 text-foreground/70 hover:text-destructive hover:bg-destructive/10"
            onClick={onCancelReply}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}
      {!canPost ? null : voiceRecorder.isRecording ? (
        <VoiceRecordingIndicator
          isRecording={voiceRecorder.isRecording}
          duration={voiceRecorder.formattedDuration}
          audioLevel={voiceRecorder.audioLevel}
          onCancel={voiceRecorder.cancelRecording}
          onStop={voiceRecorder.stopRecording}
        />
      ) : (
        <div className="flex flex-col gap-1">
          {mediaPreviews.length > 0 && (
            <div className="flex gap-2 overflow-x-auto pb-1 px-1">
              {mediaPreviews.map((preview, index) => (
                <div key={index} className="relative flex-shrink-0">
                  {preview.type === "video" ? (
                    <div className="relative w-20 h-20 bg-card/50 border border-white/10 rounded-xl overflow-hidden">
                      <video src={preview.url} className="w-full h-full object-cover" muted playsInline preload="metadata" />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/40 backdrop-blur-sm">
                        <Play className="h-5 w-5 text-white" />
                      </div>
                    </div>
                  ) : preview.type === "image" ? (
                    <img
                      src={preview.url}
                      alt={`Attachment ${index + 1}`}
                      className="w-20 h-20 object-cover rounded-xl border border-white/10"
                    />
                  ) : (
                    <div
                      className="w-20 h-20 bg-card/50 border border-white/10 rounded-xl flex flex-col items-center justify-center px-1 text-center"
                      title={preview.file?.name}
                    >
                      {preview.type === "music" ? (
                        <Music className="h-6 w-6 text-brand mb-1" />
                      ) : (
                        <FileText className="h-6 w-6 text-brand mb-1" />
                      )}
                      <span className="text-[10px] leading-tight truncate w-full text-muted-foreground">
                        {preview.file?.name}
                      </span>
                    </div>
                  )}
                  <Button
                    type="button"
                    size="icon"
                    variant="destructive"
                    className="absolute -top-1 -right-1 h-6 w-6 rounded-full bg-black/50 hover:bg-destructive text-destructive-foreground shadow-md transition-colors"
                    onClick={() => onRemovePreview(index)}
                  >
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}
          {isEmpty && !sending && !messagesLoading && showQuickPresets && (
            <div className="flex flex-wrap gap-2 pb-1 px-1">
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
                  onClick={() => onValueChange(preset)}
                  className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-muted/50 hover:bg-brand/[0.08] hover:text-brand hover:border-brand/30 transition-colors disabled:opacity-50 disabled:pointer-events-none"
                >
                  {preset}
                </button>
              ))}
            </div>
          )}

          <div data-emoji-anchor="true" className={`flex items-end gap-0.5 bg-card/90 border border-white/10 px-2 py-1.5 transition-colors focus-within:border-brand/40 focus-within:ring-1 focus-within:ring-brand/30 ${replyingTo ? "-mt-1 rounded-b-xl rounded-t-none" : "rounded-xl"}`}>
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
              title="Upload a file"
              className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0 rounded-full text-muted-foreground hover:bg-brand/[0.08] hover:text-brand transition-colors"
              onClick={() => fileInputRef.current?.click()}
            >
              <Plus className="h-6 w-6" />
            </Button>

            <div className="relative flex-1 min-w-0">
              <div
                ref={mirrorRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words px-3 py-2 text-base sm:text-[15px] leading-relaxed text-foreground"
              >
                <ComposerEmojiPreview text={value} customEmojis={customEmojis} />
              </div>
            <AutoResizeTextarea
              ref={textareaRef}
              placeholder={placeholder ?? "Message"}
              value={value}
              maxRows={23}
              onScroll={syncMirrorScroll}
              onChange={(e) => {
                const next = unlimitedChars
                  ? e.target.value
                  : e.target.value.slice(0, maxChars);
                onValueChange(next);
                const caret = e.target.selectionStart ?? next.length;
                detectTriggers(next, caret);
                if (next.trim()) {
                  onTyping();
                }
              }}
              onKeyUp={(e) => {
                const el = e.currentTarget;
                const caret = el.selectionStart ?? el.value.length;
                detectTriggers(el.value, caret);
              }}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (mentionState && mentionKeyHandlerRef.current) {
                  const consumed = mentionKeyHandlerRef.current(e.nativeEvent);
                  if (consumed) return;
                }
                if (emojiState && emojiKeyHandlerRef.current) {
                  const consumed = emojiKeyHandlerRef.current(e.nativeEvent);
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
              className="relative z-10 w-full min-h-[44px] sm:min-h-[40px] px-3 py-2.5 sm:py-2 text-base sm:text-[15px] leading-relaxed text-transparent caret-foreground border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 resize-none placeholder:text-muted-foreground selection:bg-primary/30"
              style={{ WebkitTextFillColor: "transparent" }}
            />
            </div>

            {mentionState && (
              <MentionAutocomplete
                query={mentionState.query}
                scope={mentionScope}
                dmMembers={dmMembers}
                mentionRoles={mentionRoles}
                mentionChannels={mentionChannels}
                mode={mentionState.kind}
                allowEveryone={allowEveryoneMentions}
                anchorEl={textareaRef.current}
                registerKeyHandler={(h) => {
                  mentionKeyHandlerRef.current = h;
                }}
                onDismiss={() => setMentionState(null)}
                onSelect={(mention) => {
                  if (!mentionState) return;
                  const start = mentionState.start;
                  const queryLen = mentionState.query.length;
                  const before = value.slice(0, start);
                  const after = value.slice(start + 1 + queryLen);
                  const insert = mention.startsWith("<") ? `${mention} ` : `@${mention} `;
                  const next = before + insert + after;
                  onValueChange(next);
                  setMentionState(null);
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

            {emojiState && (
              <EmojiAutocomplete
                query={emojiState.query}
                anchorEl={textareaRef.current}
                registerKeyHandler={(h) => {
                  emojiKeyHandlerRef.current = h;
                }}
                onDismiss={() => setEmojiState(null)}
                onSelect={(name) => {
                  if (!emojiState) return;
                  const start = emojiState.start;
                  const queryLen = emojiState.query.length;
                  const insert = `:${name}: `;
                  insertAtCaret(insert, start, 1 + queryLen);
                  setEmojiState(null);
                }}
              />
            )}

            {canPost && (isMobile ? (
              <>
                <Sheet open={gifPickerOpen} onOpenChange={onGifPickerOpenChange}>
                  <SheetTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      title="Send a GIF"
                      className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0 rounded-full text-muted-foreground hover:bg-brand/[0.08] hover:text-brand transition-colors"
                      >
                      <span className="rounded-[4px] border border-current px-1 py-px text-[9px] font-extrabold leading-none">GIF</span>
                    </Button>
                  </SheetTrigger>
                  <SheetContent
                    side="bottom"
                    className="rounded-t-2xl border-t border-border p-0 pb-[env(safe-area-inset-bottom)]"
                  >
                    <GifPicker onSelect={(gif) => { setMentionState(null); setEmojiState(null); onGifSelect(gif); }} onSelectMany={onGifSelectMany ? (gifs) => { setMentionState(null); setEmojiState(null); onGifSelectMany(gifs); } : undefined} maxSelect={gifSelectionLimit} className="w-full" />
                  </SheetContent>
                </Sheet>
                <Sheet open={expressionOpen} onOpenChange={setExpressionOpen}>
                  <SheetTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      title="Emoji and stickers"
                      aria-label="Emoji and stickers"
                      className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0 rounded-full text-muted-foreground hover:bg-brand/[0.08] hover:text-brand transition-colors"
                    >
                      <Smile className="h-6 w-6" />
                    </Button>
                  </SheetTrigger>
                  <SheetContent
                    side="bottom"
                    className="rounded-t-2xl border-t border-border p-0 pb-[env(safe-area-inset-bottom)]"
                  >
                    <LazyExpressionPicker
                      mode="composer"
                      onSelectEmoji={(emoji) => {
                        insertAtCaret(emoji.startsWith(":") ? `${emoji} ` : emoji);
                      }}
                      onSelectSticker={(sticker) => {
                        setExpressionOpen(false);
                        onStickerSelect?.(sticker);
                      }}
                    />
                  </SheetContent>
                </Sheet>
              </>
            ) : (
              <>
                <Popover open={gifPickerOpen} onOpenChange={onGifPickerOpenChange}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      title="Send a GIF"
                      className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0 rounded-full text-muted-foreground hover:bg-brand/[0.08] hover:text-brand transition-colors"
                      >
                      <span className="rounded-[4px] border border-current px-1 py-px text-[9px] font-extrabold leading-none">GIF</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    className="w-auto border-border p-0"
                    side="top"
                    align="end"
                  >
                    <GifPicker onSelect={(gif) => { setMentionState(null); setEmojiState(null); onGifSelect(gif); }} onSelectMany={onGifSelectMany ? (gifs) => { setMentionState(null); setEmojiState(null); onGifSelectMany(gifs); } : undefined} maxSelect={gifSelectionLimit} />
                  </PopoverContent>
                </Popover>
                <Popover open={expressionOpen} onOpenChange={setExpressionOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      title="Emoji and stickers"
                      aria-label="Emoji and stickers"
                      className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0 rounded-full text-muted-foreground hover:bg-brand/[0.08] hover:text-brand transition-colors"
                    >
                      <Smile className="h-6 w-6" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto border-none p-0 bg-transparent shadow-none" side="top" align="end">
                    <LazyExpressionPicker
                      mode="composer"
                      onSelectEmoji={(emoji) => {
                        insertAtCaret(emoji.startsWith(":") ? `${emoji} ` : emoji);
                        textareaRef.current?.focus();
                      }}
                      onSelectSticker={(sticker) => {
                        setExpressionOpen(false);
                        onStickerSelect?.(sticker);
                      }}
                    />
                  </PopoverContent>
                </Popover>
              </>
            ))}

            {canPost && !(isDM && !isGroupConv) && (
              <CreatePollDialog
                channel={pollChannel}
                conversationId={conversationIdProp}
                messagesTable={messagesTable}
                trigger={
                  <Button type="button" size="icon" variant="ghost" title="Create poll" className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0 rounded-full text-muted-foreground hover:bg-brand/[0.08] hover:text-brand transition-colors">
                    <BarChart3 className="h-5 w-5" />
                  </Button>
                }
              />
            )}

            {value.trim() || mediaPreviews.length > 0 ? (
              <>
                <div className="mx-1 h-6 w-px self-center bg-border" aria-hidden="true" />
                <Button type="submit" size="icon" variant="default" disabled={sending} title="Send" className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0">
                  <SendHorizontal className="h-5 w-5" />
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                onClick={voiceRecorder.startRecording}
                title="Record voice message"
                className="h-11 w-11 sm:h-9 sm:w-9 flex-shrink-0 rounded-full text-muted-foreground hover:bg-brand/[0.08] hover:text-brand hover:shadow-[0_0_0_1px_hsl(var(--brand)/0.2)] transition-colors"
              >
                <Mic className="h-5 w-5" />
              </Button>
            )}
          </div>

          {!unlimitedChars && (
            <div
              className={`text-[10px] self-end pr-1 tabular-nums ${
                value.length >= maxChars
                  ? "text-destructive"
                  : value.length >= maxChars - 100
                  ? "text-amber-500"
                  : "text-muted-foreground"
              }`}
            >
              {value.length}/{maxChars}
            </div>
          )}
        </div>
      )}
    </form>
  );
}
