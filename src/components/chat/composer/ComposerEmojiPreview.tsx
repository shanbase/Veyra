import React from "react";
import { EMOJI_SHORTCODES } from "@/lib/chat/emojiShortcodes";
import { EmojiImage, EmojiText } from "@/components/chat/messages/EmojiImage";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";
import { isSingleEmoji } from "@/lib/chat/twemoji";

/**
 * Live preview of the composer text: renders :shortcodes: (custom server
 * emoji first, then universal unicode) and raw unicode emoji as images,
 * exactly like MessageMarkdown will after sending — but while typing.
 *
 * Rendered in a mirror div UNDER a transparent-text textarea, so the caret
 * stays editable and the preview tracks scroll/wrapping pixel-for-pixel.
 * Only swaps text that resolves to a real emoji; everything else is plain
 * text, so partial typing like ":plea" stays untouched until it completes.
 */

interface ComposerEmojiPreviewProps {
  text: string;
  /** name -> image url for custom emoji (merged across joined servers). */
  customEmojis?: Record<string, string>;
}

const SHORTCODE_RE = /^:([a-z0-9_]{2,32}):/;

export function ComposerEmojiPreview({ text, customEmojis }: ComposerEmojiPreviewProps) {
  const nodes = React.useMemo(() => {
    const out: React.ReactNode[] = [];
    let i = 0;
    let buf = "";
    let key = 0;
    const flush = () => {
      if (!buf) return;
      out.push(
        <EmojiText key={`t-${key++}`} text={buf} size="inline" />,
      );
      buf = "";
    };
    while (i < text.length) {
      if (text[i] === ":") {
        const m = text.slice(i).match(SHORTCODE_RE);
        if (m) {
          const name = m[1];
          const custom = customEmojis?.[name];
          const unicode = EMOJI_SHORTCODES[name];
          if (custom) {
            flush();
            out.push(
              <SignedChatImage
                key={`e-${key++}`}
                src={custom}
                alt={`:${name}:`}
                title={`:${name}:`}
                className="inline-block h-[1.375em] w-[1.375em] object-contain align-[-0.3em]"
                placeholderClassName="inline-block h-[1.375em] w-[1.375em] align-[-0.3em]"
              />,
            );
            i += m[0].length;
            continue;
          }
          if (unicode && isSingleEmoji(unicode)) {
            flush();
            out.push(
              <EmojiImage key={`u-${key++}`} emoji={unicode} title={`:${name}:`} />,
            );
            i += m[0].length;
            continue;
          }
        }
      }
      buf += text[i];
      i += 1;
    }
    flush();
    // Trailing newline needs a filler so the mirror keeps the last line's
    // height (same trick as classic textarea mirrors).
    if (text.endsWith("\n")) out.push(<br key={`br-${key++}`} />);
    return out;
  }, [text, customEmojis]);

  return <>{nodes}</>;
}
