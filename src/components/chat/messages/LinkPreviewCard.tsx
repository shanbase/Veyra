import { useEffect, useState } from "react";
import { ExternalLink, ImageOff, Music, Play, Star } from "lucide-react";
import { extractLinks, fetchLinkPreview, type LinkPreview } from "@/lib/chat/linkPreviews";
import {
  getFavoriteGifs, subscribeGifFavorites, toggleFavoriteGif, gifItemFromChatUrl,
} from "@/lib/media/gifFavorites";
import { bannerGradientCss } from "@/lib/chat/servers";
import { ServerVerifiedBadge } from "@/components/chat/ServerVerifiedBadge";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function safeHttpsUrl(url: string | null | undefined, fallback: string): string {
  try {
    const parsed = new URL(url || fallback);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : fallback;
  } catch {
    return fallback;
  }
}

function isSmallImage(preview: LinkPreview): boolean {
  const longest = Math.max(preview.image_width || 0, preview.image_height || 0);
  return longest > 0 && longest < 300;
}

function isGifImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    return /\.gif$/i.test(new URL(url).pathname);
  } catch {
    return /\.gif($|[?#])/i.test(url);
  }
}

export function LinkPreviewCard({ url }: { url: string }) {
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [iconFailed, setIconFailed] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);
  const [cardIconFailed, setCardIconFailed] = useState(false);
  const signedCardIcon = useSignedChatUrl(preview?.server_card?.icon_url ?? null);
  const signedCardBanner = useSignedChatUrl(preview?.server_card?.banner_url ?? null);
  const [favoriteGifIds, setFavoriteGifIds] = useState<Set<string>>(
    () => new Set(getFavoriteGifs().map((gif) => gif.id)),
  );

  useEffect(
    () =>
      subscribeGifFavorites(() =>
        setFavoriteGifIds(new Set(getFavoriteGifs().map((gif) => gif.id))),
      ),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setPreview(null);
    setImageFailed(false);
    setIconFailed(false);
    setBannerFailed(false);
    setCardIconFailed(false);
    void fetchLinkPreview(url).then((result) => {
      if (cancelled) return;
      setPreview(result);
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [url]);

  if (!loaded) {
    return (
      <div aria-hidden="true" className="mt-2 w-full max-w-[420px] animate-pulse rounded-xl border border-border/70 bg-muted/30 p-3">
        <div className="h-3 w-24 rounded bg-muted-foreground/20" />
        <div className="mt-2.5 h-4 w-2/3 rounded bg-muted-foreground/20" />
        <div className="mt-2 h-3 w-full rounded bg-muted-foreground/15" />
        <div className="mt-1.5 h-3 w-5/6 rounded bg-muted-foreground/15" />
      </div>
    );
  }

  if (!preview) return null;

  const domain = preview.site_name || hostnameOf(preview.url || url);
  const href = safeHttpsUrl(preview.url, url);
  const hasImage = Boolean(preview.image) && !imageFailed;
  const largeImage = hasImage && !isSmallImage(preview);
  const tileImage = hasImage && isSmallImage(preview)
    ? preview.image
    : !hasImage && preview.icon && !iconFailed ? preview.icon : null;
  const isVideo = preview.media_type === "video";
  const isAudio = preview.media_type === "audio" || preview.media_type === "music";

  // Server invite links: rich card with banner, icon, description, members.
  if (preview.server_card) {
    const card = preview.server_card;
    const showBannerImg = Boolean(signedCardBanner) && !bannerFailed;
    return (
      <div className="mt-2 w-full max-w-[400px] overflow-hidden rounded-xl border border-border/70 bg-muted/30 shadow-sm">
        <div
          className="h-28 w-full bg-muted"
          style={
            showBannerImg
              ? undefined
              : {
                  background: card.banner_gradient
                    ? bannerGradientCss(card.banner_gradient)
                    : "linear-gradient(135deg, hsl(var(--primary) / 0.22), hsl(var(--muted)))",
                }
          }
        >
          {showBannerImg && (
            <img
              src={signedCardBanner as string}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
              onError={() => setBannerFailed(true)}
            />
          )}
        </div>
        <div className="px-3 pb-3">
          <div className="relative -mt-7 mb-2 h-14 w-14 overflow-hidden rounded-xl border-4 border-card bg-sidebar-accent">
            {signedCardIcon && !cardIconFailed ? (
              <img
                src={signedCardIcon}
                alt=""
                loading="lazy"
                className="h-full w-full object-cover"
                onError={() => setCardIconFailed(true)}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center font-bold text-muted-foreground">
                {card.name?.[0]?.toUpperCase() || "?"}
              </div>
            )}
          </div>
          <p className="flex items-center gap-1.5 truncate font-semibold leading-tight">
            <span className="truncate">{card.name}</span>
            {card.is_verified && <ServerVerifiedBadge />}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {card.member_count} {card.member_count === 1 ? "Member" : "Members"}
          </p>
          {card.description && (
            <p className="mt-1.5 line-clamp-2 text-sm text-foreground/90">{card.description}</p>
          )}
          <div className="mt-3">
            {card.expired ? (
              <span className="text-sm text-muted-foreground">This invite has expired</span>
            ) : (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="flex h-9 w-full items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                Join Server
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  // GIF pages (Tenor/Giphy share pages, direct .gif links): show the GIF
  // itself as the embed — Discord-style — instead of a thumbnail card.
  // Tenor declares its og:image at 220px, which the generic card would
  // demote to a tiny tile. Falls back to the generic card if it fails.
  if (hasImage && isGifImageUrl(preview.image)) {
    const gifItem = gifItemFromChatUrl(preview.image as string, preview.title || undefined);
    const favorited = favoriteGifIds.has(gifItem.id);
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="group relative mt-2 block w-full max-w-[400px] overflow-hidden rounded-xl border border-border/70 bg-muted/30 shadow-sm transition-colors hover:bg-muted/50"
        onClick={(e) => e.stopPropagation()}
      >
        <img
          src={preview.image as string}
          alt={preview.title || ""}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="block max-h-80 w-full bg-muted/40 object-contain"
          onError={() => setImageFailed(true)}
        />
        <button
          type="button"
          aria-label={favorited ? "Remove from favorites" : "Favorite this GIF"}
          aria-pressed={favorited}
          title={favorited ? "Remove from favorites" : "Favorite this GIF"}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleFavoriteGif(gifItem);
          }}
          className={`absolute left-1 top-1 z-10 flex h-7 w-7 items-center justify-center rounded-md bg-black/60 backdrop-blur-sm transition-all hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-yellow-300 ${
            favorited
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          }`}
        >
          <Star className={`h-4 w-4 ${favorited ? "fill-yellow-400 text-yellow-400" : "text-white/90"}`} />
        </button>
      </a>
    );
  }

  // The GIF itself is gone (e.g. an expired Discord CDN link): show a slim
  // unavailable tile instead of the generic text card.
  if (preview.image && isGifImageUrl(preview.image) && imageFailed) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="group mt-2 flex w-full max-w-[400px] items-center gap-2 rounded-xl border border-dashed border-border/70 bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground shadow-sm transition-colors hover:bg-muted/50"
        onClick={(e) => e.stopPropagation()}
      >
        <ImageOff className="h-4 w-4 flex-shrink-0" />
        <span className="truncate">GIF unavailable · {domain}</span>
        <ExternalLink className="h-3 w-3 flex-shrink-0 opacity-60" />
      </a>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="group mt-2 block w-full max-w-[420px] overflow-hidden rounded-xl border border-border/70 bg-muted/30 shadow-sm transition-colors hover:bg-muted/50"
      onClick={(e) => e.stopPropagation()}
    >
      {largeImage && (
        <div className="relative aspect-video w-full bg-muted">
          <img
            src={preview.image as string}
            alt={preview.title || ""}
            loading="lazy"
            className="h-full w-full object-cover"
            onError={() => setImageFailed(true)}
          />
          {isVideo && (
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white">
                <Play className="ml-0.5 h-5 w-5" fill="currentColor" />
              </span>
            </span>
          )}
          {isAudio && (
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/60 text-white">
                <Music className="h-5 w-5" />
              </span>
            </span>
          )}
        </div>
      )}
      <div className="flex gap-3 p-3">
        {tileImage && (
          <img
            src={tileImage}
            alt=""
            loading="lazy"
            className="h-12 w-12 flex-shrink-0 rounded-lg border border-border/60 bg-background/50 object-contain p-1"
            onError={() => { setImageFailed(true); setIconFailed(true); }}
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            {largeImage && preview.icon && !iconFailed && (
              <img
                src={preview.icon}
                alt=""
                loading="lazy"
                className="h-4 w-4 flex-shrink-0 rounded-[3px] object-contain"
                onError={() => setIconFailed(true)}
              />
            )}
            <span className="truncate">{domain}</span>
            <ExternalLink className="h-3 w-3 flex-shrink-0 opacity-60" />
          </p>
          {preview.title && (
            <p className="mt-1 line-clamp-2 text-[15px] font-semibold leading-snug text-foreground group-hover:underline">
              {preview.title}
            </p>
          )}
          {preview.description && (
            <p className="mt-1 line-clamp-3 text-[13px] leading-relaxed text-muted-foreground">
              {preview.description}
            </p>
          )}
          {preview.author && (
            <p className="mt-1.5 truncate text-[11px] text-muted-foreground">
              by <span className="font-medium text-foreground/80">{preview.author}</span>
            </p>
          )}
        </div>
      </div>
    </a>
  );
}

export function MessageLinkPreviews({ content }: { content: string | null | undefined }) {
  const links = extractLinks(content, 2);
  if (!links.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {links.map((url) => (
        <LinkPreviewCard key={url} url={url} />
      ))}
    </div>
  );
}
