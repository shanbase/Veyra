import { useEffect, useMemo, useRef, useState } from "react";
import { SmilePlus } from "lucide-react";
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

  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!anchorEl) return;
    const update = () => {
      const r = anchorEl.getBoundingClientRect();
      setPos({ left: r.left, bottom: window.innerHeight - r.top + 6 });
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
      style={{ position: "fixed", left: pos.left, bottom: pos.bottom, zIndex: 60 }}
      className="w-72 max-w-[90vw] rounded-lg border border-border bg-popover shadow-lg overflow-hidden"
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="px-3 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground border-b border-border flex items-center gap-1.5">
        <SmilePlus className="h-3 w-3" /> Emoji matching “{query}”
      </div>
      <div className="max-h-64 overflow-y-auto py-1">
        {suggestions.map((it, idx) => {
          const isActive = idx === activeIdx;
          return (
            <button
              key={it.name}
              type="button"
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => onSelect(it.name)}
              className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left ${isActive ? "bg-accent" : ""}`}
            >
              <div className="h-7 w-7 rounded-md bg-muted flex items-center justify-center flex-shrink-0">
                {it.url ? (
                  <SignedChatImage
                    src={it.url}
                    alt={`:${it.name}:`}
                    className="h-5 w-5 object-contain"
                    placeholderClassName="h-5 w-5"
                    draggable={false}
                  />
                ) : it.unicode ? (
                  <EmojiImage emoji={it.unicode} size="reaction" />
                ) : null}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">:{it.name}:</div>
                <div className="text-xs text-muted-foreground truncate">
                  {it.url ? (it.serverName ? `Custom emoji · ${it.serverName}` : "Custom emoji") : "Emoji"}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
