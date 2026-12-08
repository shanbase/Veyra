import { useEffect, useMemo, useRef, useState } from "react";
import { useExpressions } from "@/lib/chat/expressionsStore";
import { EMOJI_SHORTCODES } from "@/lib/chat/emojiShortcodes";
import { EmojiImage } from "@/components/chat/messages/EmojiImage";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";

interface EmojiAutocompleteProps {
  query: string;
  anchorEl: HTMLElement | null;
  onSelect: (name: string) => void;
  onDismiss: () => void;
  registerKeyHandler?: (handler: (e: KeyboardEvent) => boolean) => void;
}

const MAX_RESULTS = 64;

export function EmojiAutocomplete({ query, anchorEl, onSelect, onDismiss, registerKeyHandler }: EmojiAutocompleteProps) {
  const emojiMap = useExpressions((s) => s.emojiMap);
  const emojisByServer = useExpressions((s) => s.emojisByServer);
  const servers = useExpressions((s) => s.servers);
  const [activeIdx, setActiveIdx] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    type Suggestion = { name: string; url?: string; unicode?: string; serverName?: string };
    const out: Suggestion[] = [];

    const serverNameById = new Map(servers.map((s) => [s.id, s.name]));
    for (const [serverId, list] of Object.entries(emojisByServer)) {
      for (const e of list) {
        if (e.name.includes(q)) {
          out.push({ name: e.name, url: e.url, serverName: serverNameById.get(serverId) });
        }
      }
    }
    for (const [name, unicode] of Object.entries(EMOJI_SHORTCODES)) {
      if (name.includes(q) && !(name in emojiMap)) out.push({ name, unicode });
    }
    // Discord-style ranking: prefix matches first, then server emoji, then
    // earliest substring position, then shorter names.
    const tierOf = (it: Suggestion) => (it.name.startsWith(q) ? 0 : 1);
    out.sort((a, b) => {
      const byTier = tierOf(a) - tierOf(b);
      if (byTier) return byTier;
      const aCustom = a.url ? 0 : 1;
      const bCustom = b.url ? 0 : 1;
      if (aCustom !== bCustom) return aCustom - bCustom;
      const byPos = a.name.indexOf(q) - b.name.indexOf(q);
      if (byPos) return byPos;
      if (a.name.length !== b.name.length) return a.name.length - b.name.length;
      return a.name.localeCompare(b.name);
    });
    return out.slice(0, MAX_RESULTS);
  }, [query, emojiMap, emojisByServer, servers]);

  useEffect(() => {
    setActiveIdx((idx) => Math.min(idx, Math.max(0, suggestions.length - 1)));
  }, [suggestions.length]);

  // Keep the active row visible by scrolling the LIST only. (scrollIntoView
  // also pans the window, which re-measures the panel and made it jump
  // left/right on hover.)
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>("[data-active='true']");
    if (!list || !active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  }, [activeIdx]);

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
      // Span the full composer bar width, edge to edge, like Discord —
      // measured from the bar itself, not estimated from the textarea.
      const bar = anchorEl.closest<HTMLElement>("[data-emoji-anchor]");
      const r = (bar ?? anchorEl).getBoundingClientRect();
      const width = Math.max(300, Math.min(r.width, window.innerWidth - 16));
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setPos({ left, bottom: window.innerHeight - r.top + 6, width });
    };
    update();
    // Re-measure once after mount settles (sidebar/layout animations can
    // still be moving the composer bar on the first paint).
    const settle = setTimeout(update, 60);
    window.addEventListener("resize", update);
    return () => {
      clearTimeout(settle);
      window.removeEventListener("resize", update);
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
      <div ref={listRef} className="relative max-h-[clamp(200px,min(560px,calc(100dvh-240px)),560px)] overflow-y-auto px-1.5 pb-1.5 space-y-0.5">
        {suggestions.map((it, idx) => {
          const isActive = idx === activeIdx;
          return (
            <button
              key={it.name}
              type="button"
              data-active={isActive}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => onSelect(it.name)}
              className={`flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-base ${isActive ? "bg-accent text-accent-foreground" : "text-foreground/90 hover:bg-accent/60"}`}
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
