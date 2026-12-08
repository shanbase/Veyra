import React, { useState } from "react";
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

// URLs the CDN 404'd this session — fall back to the native glyph instantly
// instead of re-requesting (and flashing a broken image) on every remount.
const failedUrls = new Set<string>();

const FALLBACK_CLASSES: Record<keyof typeof SIZE_CLASSES, string> = {
  inline: "inline-block text-[1.375em] leading-none align-[-0.3em]",
  reaction: "inline-flex h-5 w-5 items-center justify-center text-base leading-none",
  picker: "inline-flex h-6 w-6 items-center justify-center text-xl leading-none",
};

export function EmojiImage({ emoji, size = "inline", title, className }: EmojiImageProps) {
  const clean = emoji.trim();
  const url = twemojiUrl(clean);
  const [failed, setFailed] = useState(() => failedUrls.has(url));
  if (!isSingleEmoji(emoji) || failed) {
    return (
      <span
        title={title ?? clean}
        className={`${FALLBACK_CLASSES[size]} ${className ?? ""}`}
      >
        {clean}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt={clean}
      title={title ?? clean}
      draggable={false}
      loading="lazy"
      onError={() => {
        failedUrls.add(url);
        setFailed(true);
      }}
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
