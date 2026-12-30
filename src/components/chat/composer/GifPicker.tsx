import { useCallback, useEffect, useRef, useState } from "react";
import { Search, Loader2, Star, Sparkles } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  fetchTrendingGifs,
  searchGifs,
  type GifItem,
} from "@/lib/media/giphy";
import {
  getFavoriteGifs,
  hydrateGifFavorites,
  subscribeGifFavorites,
  toggleFavoriteGif,
} from "@/lib/media/gifFavorites";
import { cn } from "@/lib/utils";
import { toast } from "@/hooks/use-toast";

interface GifPickerProps {
  onSelect: (gif: GifItem) => void;
  className?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

type Category = "trending" | "hello" | "sad" | "angry" | "favorites";

const CATEGORIES: Array<{
  value: Category;
  label: string;
}> = [
  { value: "trending", label: "Trending" },
  { value: "hello", label: "Hello" },
  { value: "sad", label: "Sad" },
  { value: "angry", label: "Angry" },
  { value: "favorites", label: "Favorites" },
];

const SEARCH_TERM: Record<Category, string> = {
  trending: "",
  hello: "hello",
  sad: "sad",
  angry: "angry",
  favorites: "",
};

const LONG_PRESS_MS = 450;

export function GifPicker({
  onSelect,
  className,
  open,
  onOpenChange,
}: GifPickerProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("trending");
  const [gifs, setGifs] = useState<GifItem[]>([]);
  const [favorites, setFavorites] = useState<GifItem[]>(() => getFavoriteGifs());
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(
    () => new Set(getFavoriteGifs().map((gif) => gif.id)),
  );
  const [loading, setLoading] = useState(true);
  const [selectedGif, setSelectedGif] = useState<GifItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);
  const longPressRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean }>({
    timer: null,
    fired: false,
  });

  useEffect(() => subscribeGifFavorites(() => {
    const items = getFavoriteGifs();
    setFavorites(items);
    setFavoriteIds(new Set(items.map((gif) => gif.id)));
  }), []);

  useEffect(() => { void hydrateGifFavorites(); }, []);

  const searching = query.trim().length > 0;
  const visibleGifs = searching || category === "trending" ? gifs : favorites;
  const showLoading = (searching || category === "trending") && loading && visibleGifs.length === 0;

  const loadGifs = useCallback(() => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    const promise = searching
      ? searchGifs(query.trim())
      : category === "trending"
        ? fetchTrendingGifs()
        : searchGifs(SEARCH_TERM[category]);
    promise
      .then((results) => {
        if (requestRef.current !== requestId) return;
        setGifs(results);
      })
      .catch((err) => {
        if (requestRef.current !== requestId) return;
        setGifs([]);
        setError(err instanceof Error ? err.message : "Could not load GIFs.");
      })
      .finally(() => {
        if (requestRef.current === requestId) setLoading(false);
      });
  }, [searching, query, category]);

  useEffect(() => {
    if (searching || category !== "trending") return;
    loadGifs();
  }, [searching, category, loadGifs]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const timer = setTimeout(() => loadGifs(), 300);
    return () => clearTimeout(timer);
  }, [query, loadGifs]);

  useEffect(() => {
    clearLongPress();
    setSelectedGif(null);
  }, [category]);

  const clearLongPress = useCallback(() => {
    if (longPressRef.current.timer) {
      clearTimeout(longPressRef.current.timer);
      longPressRef.current.timer = null;
    }
  }, []);

  const startLongPress = (gif: GifItem) => {
    clearLongPress();
    longPressRef.current.fired = false;
    longPressRef.current.timer = setTimeout(() => {
      longPressRef.current.fired = true;
      toggleFavoriteGif(gif);
      try { navigator.vibrate?.(30); } catch { void 0; }
    }, LONG_PRESS_MS);
  };

  const handleTileClick = (gif: GifItem) => {
    if (longPressRef.current.fired) {
      longPressRef.current.fired = false;
      return;
    }
    // Discord behavior: click selects the GIF and shows a preview bar with Send.
    setSelectedGif(gif);
  };

  const handleSendSelected = () => {
    if (!selectedGif) return;
    onSelect(selectedGif);
    setSelectedGif(null);
    if (onOpenChange) onOpenChange(false);
  };

  const handleFavoriteClick = (gif: GifItem, event: React.MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
    toggleFavoriteGif(gif);
  };

  const isFavorited = (gif: GifItem) => favoriteIds.has(gif.id);
  const isSelected = (gif: GifItem) => selectedGif?.id === gif.id;

  return (
    <div className={cn(
      "flex flex-col w-full rounded-xl border border-border bg-background/80 backdrop-blur-sm shadow-[0_20px_40px_-10px_hsl(var(--foreground)/0.12)]",
      className ?? "w-[min(460px,calc(100vw-2rem))]",
    )}>
      {/* Header — Discord style: title + close when in dialog mode */}
      {open && onOpenChange ? (
        <div className="px-4 py-3 border-b border-border flex items-center justify-between bg-background/50">
          <h2 className="text-sm font-medium">GIF</h2>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            aria-label="Close GIF picker"
          >
            <span className="h-4 w-4 flex items-center justify-center">✕</span>
          </button>
        </div>
      ) : null}

      <div className="px-3 py-2 border-b border-border">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 shrink-0 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search GIFs…"
            className="h-9 pl-9 pr-3 border-0 bg-transparent shadow-none focus-visible:ring-0 text-sm placeholder:text-muted-foreground/70"
          />
        </div>
      </div>

      {!searching && (
        <div className="px-3 py-1 border-b border-border">
          <div className="flex gap-1 overflow-x-auto pb-1 scrollbar-hide">
            {CATEGORIES.map((cat) => {
              const active = category === cat.value;
              const hasFavCount = cat.value === "favorites" && favorites.length > 0;
              return (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => { setCategory(cat.value); setQuery(""); setSelectedGif(null); }}
                  className={cn(
                    "flex items-center gap-1.5 shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-200 whitespace-nowrap",
                    active
                      ? "bg-brand text-brand-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {cat.label}
                  {hasFavCount && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[hsl(var(--brand))]/0.15 text-[hsl(var(--brand))] text-[10px] font-bold px-1.5">
                      {favorites.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto overscroll-contain p-2" style={{ minHeight: "420px", maxHeight: "min(62vh, 560px)" }}>
        {showLoading ? (
          <div className="flex h-full flex-col items-center justify-center gap-2">
            <Loader2 className="h-6 w-6 text-[hsl(var(--brand))] animate-spin" />
            <p className="text-xs font-medium text-muted-foreground">Loading GIFs…</p>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-sm text-foreground">{error}</p>
            <button
              type="button"
              onClick={() => { setError(null); loadGifs(); }}
              className="text-xs font-medium text-[hsl(var(--brand))] underline-offset-4 hover:underline"
            >
              Try again
            </button>
          </div>
        ) : visibleGifs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-[hsl(var(--brand))/0.1] text-[hsl(var(--brand))]">
              <Sparkles className="h-7 w-7" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">
              {category === "favorites" ? "No favorite GIFs yet" : "No GIFs found"}
            </h3>
            <p className="text-xs text-muted-foreground">
              {category === "favorites"
                ? "Press and hold a GIF — or tap the star — to save it here."
                : "Try a different search term."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {visibleGifs.map((gif) => {
              const favorited = isFavorited(gif);
              const sel = isSelected(gif);
              return (
                <div
                  key={gif.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleTileClick(gif)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      handleTileClick(gif);
                    }
                  }}
                  onTouchStart={() => startLongPress(gif)}
                  onTouchEnd={clearLongPress}
                  onTouchMove={clearLongPress}
                  onTouchCancel={clearLongPress}
                  onContextMenu={(event) => event.preventDefault()}
                  className={cn(
                    "group relative cursor-pointer overflow-hidden rounded-xl bg-muted select-none aspect-[4/3]",
                    "transition-all duration-200 ease-out",
                    sel
                      ? "ring-2 ring-[hsl(var(--brand))] ring-offset-1 shadow-[0_0_0_2px_hsl(var(--brand)/0.35)]"
                      : "group-hover:scale-105",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--brand))] focus-visible:ring-offset-1",
                    "[-webkit-touch-callout:none] [-webkit-user-select:none] [touch-action:manipulation]",
                  )}
                  title={gif.title}
                >
                  <img
                    src={gif.previewUrl}
                    alt={gif.title}
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
                  <button
                    type="button"
                    aria-label={favorited ? "Remove from favorites" : "Add to favorites"}
                    aria-pressed={favorited}
                    onClick={(event) => handleFavoriteClick(gif, event)}
                    className={cn(
                      "absolute left-2 top-2 flex h-7 w-7 items-center justify-center rounded-lg",
                      "bg-black/40 backdrop-blur-md transition-all duration-200",
                      favorited
                        ? "text-[hsl(var(--brand))] ring-1 ring-[hsl(var(--brand))] shadow-[0_0_0_1px_hsl(var(--brand)/0.4)]"
                        : "text-white/80 hover:bg-black/60 hover:text-white",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--brand))] focus-visible:ring-offset-1",
                    )}
                  >
                    <Star className={cn("h-3.5 w-3.5", favorited ? "fill-[hsl(var(--brand))]" : "")} />
                  </button>
                  {sel && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/20 backdrop-blur-sm">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/90 shadow-md">
                        <span className="text-[hsl(var(--brand))] font-bold">✓</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {loading && visibleGifs.length > 0 && (
          <div className="flex justify-center py-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-[hsl(var(--brand))]" />
          </div>
        )}
      </div>

      {/* Discord-style preview bar: selected GIF preview + Send */}
      {selectedGif && (
        <div className="border-t border-border px-3 py-3 bg-background/50 backdrop-blur">
          <div className="flex items-center gap-3">
            <div className="relative h-12 w-16 flex-shrink-0 rounded-lg overflow-hidden bg-muted">
              <img
                src={selectedGif.previewUrl}
                alt=""
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">{selectedGif.title}</p>
              <p className="text-xs text-muted-foreground">Tap to reselect · Send to post</p>
            </div>
            <Button
              onClick={handleSendSelected}
              className="flex-shrink-0"
              disabled={!onSelect}
            >
              Send
            </Button>
          </div>
        </div>
      )}

      {!selectedGif && (
        <div className="border-t border-border px-3 py-2">
          <p className="flex items-center justify-center gap-1 text-[10px] font-medium text-muted-foreground">
            Powered by <span className="text-[hsl(var(--brand))] font-semibold">GIPHY</span>
          </p>
        </div>
      )}
    </div>
  );
}
