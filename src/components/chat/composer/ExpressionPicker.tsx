import EmojiPicker, { EmojiStyle, Theme, Categories } from "emoji-picker-react";
import { useEffect, useMemo, useState } from "react";
import { SmilePlus, Sticker as StickerIcon, Search } from "lucide-react";
import { useExpressions } from "@/lib/chat/expressionsStore";
import type { ServerSticker } from "@/lib/chat/servers";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";
import { prefetchChatUrls, signChatUrl } from "@/lib/media/mediaUrl";

export type ExpressionKind = "emoji" | "custom-emoji" | "sticker";

interface ExpressionPickerProps {
  /** Composer mode: pick inserts the value, sticker sends immediately. */
  onSelectEmoji: (emoji: string) => void;
  onSelectSticker?: (sticker: ServerSticker) => void;
  /** Reaction mode: no sticker tab, custom emoji still offered. */
  mode?: "composer" | "reaction";
  className?: string;
}

const SEARCH_DEBOUNCE_MS = 150;

export function ExpressionPicker({ onSelectEmoji, onSelectSticker, mode = "composer", className }: ExpressionPickerProps) {
  const userId = useExpressions((s) => s.userId);
  const servers = useExpressions((s) => s.servers);
  const emojisByServer = useExpressions((s) => s.emojisByServer);
  const stickersByServer = useExpressions((s) => s.stickersByServer);
  const ensureLoaded = useExpressions((s) => s.ensureLoaded);
  const loadServerExpressions = useExpressions((s) => s.loadServerExpressions);

  const [tab, setTab] = useState<"emoji" | "stickers">("emoji");
  const [pickerTab, setPickerTab] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [isMobile, setIsMobile] = useState(typeof window !== "undefined" && window.innerWidth < 640);

  useEffect(() => {
    void ensureLoaded(userId);
  }, [ensureLoaded, userId]);

  // Keep every joined server's set warm so the sections render instantly.
  useEffect(() => {
    for (const s of servers) void loadServerExpressions(s.id);
  }, [servers, loadServerExpressions]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim().toLowerCase()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const customEmojisRaw = useMemo(() => {
    const list: Array<{ id: string; names: string[]; imgUrl: string; group?: string }> = [];
    for (const server of servers) {
      for (const e of emojisByServer[server.id] ?? []) {
        list.push({ id: e.id, names: [e.name], imgUrl: e.url, group: server.name });
      }
    }
    return list;
  }, [servers, emojisByServer]);

  // emoji-picker-react takes imgUrl directly — sign before handing them over
  // so private chat-images URLs don't 403 in the custom emoji grid.
  const [customEmojis, setCustomEmojis] = useState<typeof customEmojisRaw>([]);
  useEffect(() => {
    let cancelled = false;
    if (!customEmojisRaw.length) {
      setCustomEmojis([]);
      return;
    }
    const urls = customEmojisRaw.map((e) => e.imgUrl);
    void (async () => {
      await prefetchChatUrls(urls);
      const signed = await Promise.all(
        customEmojisRaw.map(async (e) => ({ ...e, imgUrl: (await signChatUrl(e.imgUrl)) || e.imgUrl })),
      );
      if (!cancelled) setCustomEmojis(signed);
    })();
    return () => { cancelled = true; };
  }, [customEmojisRaw]);

  const categories = useMemo(() => {
    const cats: Array<{ category: Categories; name: string; group?: string }> = [
      { category: Categories.SUGGESTED, name: "Frequently Used" },
      { category: Categories.SMILEYS_PEOPLE, name: "Smileys & People" },
      { category: Categories.ANIMALS_NATURE, name: "Animals & Nature" },
      { category: Categories.FOOD_DRINK, name: "Food & Drink" },
      { category: Categories.TRAVEL_PLACES, name: "Travel & Places" },
      { category: Categories.ACTIVITIES, name: "Activities" },
      { category: Categories.OBJECTS, name: "Objects" },
      { category: Categories.SYMBOLS, name: "Symbols" },
      { category: Categories.FLAGS, name: "Flags" },
    ];
    // One custom section per server (grouped by server name), like Discord.
    const seen = new Set<string>();
    for (const c of customEmojis) {
      if (c.group && !seen.has(c.group)) {
        seen.add(c.group);
        cats.push({ category: Categories.CUSTOM, name: c.group, group: c.group });
      }
    }
    return cats;
  }, [customEmojis]);

  const stickerGroups = useMemo(() => {
    const q = debouncedQuery;
    return servers
      .map((server) => ({
        server,
        stickers: (stickersByServer[server.id] ?? []).filter((s) => !q || s.name.includes(q)),
      }))
      .filter((g) => g.stickers.length > 0);
  }, [servers, stickersByServer, debouncedQuery]);

  const hasStickers = stickerGroups.length > 0 || servers.some((s) => (stickersByServer[s.id] ?? []).length > 0);

  const width = isMobile ? Math.min(window.innerWidth - 32, 360) : 360;
  const height = isMobile ? Math.min(window.innerHeight - 240, 400) : 420;

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xl ${className ?? ""}`}
      style={{ width, touchAction: "pan-y" }}
      onPointerDownCapture={(e) => e.stopPropagation()}
      onTouchStartCapture={(e) => e.stopPropagation()}
      onTouchMoveCapture={(e) => e.stopPropagation()}
    >
      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-border px-2 pt-2">
        <button
          type="button"
          onClick={() => setTab("emoji")}
          className={`inline-flex items-center gap-1.5 rounded-t-lg px-3 py-1.5 text-sm font-medium transition-colors ${
            tab === "emoji" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <SmilePlus className="h-4 w-4" /> Emoji
        </button>
        {mode === "composer" && (
          <button
            type="button"
            onClick={() => setTab("stickers")}
            className={`inline-flex items-center gap-1.5 rounded-t-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "stickers" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <StickerIcon className="h-4 w-4" /> Stickers
          </button>
        )}
        <div className="ml-auto relative pb-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-[calc(50%+2px)] text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === "stickers" ? "Search stickers…" : "Search emoji…"}
            className="h-7 w-36 rounded-md border border-border bg-muted/60 pl-7 pr-2 text-xs outline-none placeholder:text-muted-foreground focus:border-primary/50"
          />
        </div>
      </div>

      {tab === "emoji" ? (
        <EmojiPicker
          onEmojiClick={(data) => {
            if (data.isCustom) {
              const name = data.names[0];
              if (name) onSelectEmoji(`:${name.toLowerCase()}:`);
            } else {
              onSelectEmoji(data.emoji);
            }
          }}
          theme={Theme.DARK}
          // TWITTER style = Twemoji artwork, the same set Discord ships.
          emojiStyle={EmojiStyle.TWITTER}
          lazyLoadEmojis
          width={width}
          height={height}
          previewConfig={{ showPreview: false }}
          searchPlaceholder="Search emoji…"
          searchDisabled={Boolean(debouncedQuery)}
          customEmojis={customEmojis.length ? customEmojis : undefined}
          categories={categories.length ? categories : undefined}
        />
      ) : (
        <div className="overflow-y-auto p-3" style={{ height }}>
          {!hasStickers ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <StickerIcon className="h-8 w-8 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">No stickers yet — servers you join can add some in Server Settings → Stickers.</p>
            </div>
          ) : stickerGroups.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No stickers match “{query}”.</p>
          ) : (
            <div className="space-y-4">
              {stickerGroups.map(({ server, stickers }) => (
                <div key={server.id}>
                  <p className="mb-2 truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">{server.name}</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {stickers.map((sticker) => (
                      <button
                        key={sticker.id}
                        type="button"
                        title={`:${sticker.name}:`}
                        onClick={() => onSelectSticker?.(sticker)}
                        className="flex aspect-square items-center justify-center rounded-lg p-1.5 transition-colors hover:bg-muted"
                      >
                        <SignedChatImage
                          src={sticker.url}
                          alt={`:${sticker.name}:`}
                          className="max-h-full max-w-full object-contain"
                          placeholderClassName="h-full w-full"
                          draggable={false}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Footer hint for the emoji tab */}
      {tab === "emoji" && (
        <div className="border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
          {customEmojis.length > 0
            ? `${customEmojis.length} custom emoji from your servers — usable in every chat.`
            : "Custom emoji from servers you join show up here automatically."}
        </div>
      )}
    </div>
  );
}

// Reaction popovers only need emoji (unicode + custom), never stickers.
export function ReactionEmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  const [tab, setPickerTab] = useState<string | null>(null);
  void tab;
  void setPickerTab;
  return <ExpressionPicker mode="reaction" onSelectEmoji={onSelect} />;
}

// Back-compat: the old unicode-only picker name used across ChatView.
export function FullEmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  return <ExpressionPicker mode="reaction" onSelectEmoji={onSelect} />;
}
