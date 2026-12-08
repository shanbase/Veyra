import React from "react";
import { splitEmojiGraphemes, twemojiUrl, isSingleEmoji } from "@/lib/chat/twemoji";

interface EmojiImageProps {
  emoji: string;
  size?: "inline" | "reaction" | "picker";
  title?: string;
  className?: string;
}

const SIZE_CLASSES = {
  inline: "h-[1.375em] w-[1.375em] align-[-0.3em]",
  reaction: "h-5 w-5",
  picker: "h-6 w-6",
} as const;

export function EmojiImage({ emoji, size = "inline", title, className }: EmojiImageProps) {
  if (!isSingleEmoji(emoji)) {
    return <span className={className ?? "text-base leading-none"}>{emoji}</span>;
  }
  const clean = emoji.trim();
  return (
    <img
      src={twemojiUrl(clean)}
      alt={clean}
      title={title ?? clean}
      draggable={false}
      loading="lazy"
      className={`inline-block object-contain select-none ${SIZE_CLASSES[size]} ${className ?? ""}`}
    />
  );
}

export function EmojiText({ text, size = "inline" }: { text: string; size?: "inline" | "reaction" | "picker" }) {
  const parts = splitEmojiGraphemes(text);
  if (!parts.some((p) => "emoji" in p)) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        "emoji" in part ? (
          <EmojiImage key={i} emoji={part.emoji} size={size} />
        ) : (
          <React.Fragment key={i}>{part.text}</React.Fragment>
        ),
      )}
    </>
  );
}
