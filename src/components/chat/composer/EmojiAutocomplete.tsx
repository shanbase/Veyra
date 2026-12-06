import { useEffect, useMemo, useRef, useState } from "react";
import { useExpressions } from "@/lib/chat/expressionsStore";
import { EMOJI_SHORTCODES } from "@/lib/chat/emojiShortcodes";
import { EmojiImage } from "@/components/chat/messages/EmojiImage";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";

// `:query` autocomplete for emoji shortcodes — Discord behavior. Suggests
// custom server emoji (from every server you belong to) plus the universal
// unicode shortcodes. Picking one inserts `:name:` at the caret.

interface EmojiAutocompleteProps {
  query: string;
  anchorEl: HTMLElement | null;
  onSelect: (name: string) => void;
  onDismiss: () => void;
  registerKeyHandler?: (handler: (e: KeyboardEvent) => boolean) => void;
}

const MAX_RESULTS = 8;

export function EmojiAutocomplete({ query, anchorEl, onSelect, onDismiss, registerKeyHandler }: EmojiAutocompleteProps) {
  const emojiMap = useExpressions((s) => s.emojiMap);
  const emojisByServer = useExpressions((s) => s.emojisByServer);
  const servers = useExpressions((s) => s.servers);
  const [activeIdx, setActiveIdx] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out: Array<{ name: string; url?: string; unicode?: string; serverName?: string }> = [];

    // Custom emoji first (the ones people actually type by name).
    const serverNameById = new Map(servers.map((s) => [s.id, s.name]));
    for (const [serverId, list] of Object.entries(emojisByServer)) {
      for (const e of list) {
        if (e.name.includes(q)) {
          out.push({ name: e.name, url: e.url, serverName: serverNameById.get(serverId) });
        }
      }
    }
    // Then universal unicode shortcodes.
    for (const [name, unicode] of Object.entries(EMOJI_SHORTCODES)) {
      if (out.length >= MAX_RESULTS) break;
      if (name.includes(q) && !(name in emojiMap)) out.push({ name, unicode });
    }
    out.sort((a, b) => {
      const aCustom = a.url ? 0 : 1;
      const bCustom = b.url ? 0 : 1;
      if (aCustom !== bCustom) return aCustom - bCustom;
      return a.name.length - b.name.length;
    });
    return out.slice(0, MAX_RESULTS);
  }, [query, emojiMap, emojisByServer, servers]);

  useEffect(() => {
    setActiveIdx((idx) => Math.min(idx, Math.max(0, suggestions.length - 1)));
  }, [suggestions.length]);

  useEffect(() => {
    if (!registerKeyHandler) return;
    const handler = (e: KeyboardEvent): boolean => {
      if (suggestions.length === 0) return false;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (i + 1) % suggestions.length);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const it = suggestions[activeIdx];
        if (it) onSelect(it.name);
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onDismiss();
        return true;
      }
      return false;
    };
    registerKeyHandler(handler);
    return () => registerKeyHandler(() => false);
  }, [suggestions, activeIdx, onSelect, onDismiss, registerKeyHandler]);

  const [pos, setPos] = useState<{ left: number; bottom: number; width: number } | null>(null);
  useEffect(() => {
    if (!anchorEl) return;
    const update = () => {
      const r = anchorEl.getBoundingClientRect();
      // Discord stretches the panel to roughly the composer width, not a
      // narrow dropdown anchored on the textarea alone.
      const width = Math.max(300, Math.min(640, window.innerWidth - 16, r.width + 180));
      setPos({ left: Math.min(r.left, window.innerWidth - width - 8), bottom: window.innerHeight - r.top + 6, width });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchorEl]);

  if (!pos || suggestions.length === 0) return null;

  return (
    <div
      ref={panelRef}
      style={{ position: "fixed", left: pos.left, bottom: pos.bottom, width: pos.width, zIndex: 60 }}
      className="max-w-[calc(100vw-16px)] rounded-lg border border-border/70 bg-popover shadow-xl overflow-hidden"
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="px-3 pt-2 pb-1 text-xs text-muted-foreground">
        Emoji matching :{query}
      </div>
      <div className="max-h-72 overflow-y-auto px-1.5 pb-1.5 space-y-0.5">
        {suggestions.map((it, idx) => {
          const isActive = idx === activeIdx;
          return (
            <button
              key={it.name}
              type="button"
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => onSelect(it.name)}
              className={`flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[15px] ${isActive ? "bg-accent text-accent-foreground" : "text-foreground/90 hover:bg-accent/60"}`}
            >
              {it.url ? (
                <SignedChatImage
                  src={it.url}
                  alt={`:${it.name}:`}
                  className="h-6 w-6 flex-shrink-0 object-contain"
                  placeholderClassName="h-6 w-6"
                  draggable={false}
                />
              ) : it.unicode ? (
                <EmojiImage emoji={it.unicode} size="picker" className="flex-shrink-0" />
              ) : null}
              <span className="flex-1 truncate font-medium">:{it.name}:</span>
              {it.url && it.serverName && (
                <span className="truncate text-xs text-muted-foreground">{it.serverName}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
