import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { extractLinks, fetchLinkPreview, type LinkPreview } from "@/lib/chat/linkPreviews";

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function LinkPreviewCard({ url }: { url: string }) {
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setPreview(null);
    void fetchLinkPreview(url).then((result) => {
      if (cancelled) return;
      setPreview(result);
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [url]);

  // Nothing to show while loading or when the unfurl came back empty.
  if (!loaded || !preview) return null;

  const domain = preview.site_name || hostnameOf(preview.url || url);

  return (
    <a
      href={preview.url || url}
      target="_blank"
      rel="noopener noreferrer"
      className="mt-1.5 flex max-w-md overflow-hidden rounded-lg border border-border/70 bg-muted/30 hover:bg-muted/50 transition-colors"
      onClick={(e) => e.stopPropagation()}
    >
      {preview.image && (
        <div className="w-24 sm:w-32 flex-shrink-0 bg-muted">
          <img
            src={preview.image}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
            onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
          />
        </div>
      )}
      <div className="flex-1 min-w-0 p-2.5">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground truncate flex items-center gap-1">
          {domain}
          <ExternalLink className="h-3 w-3 flex-shrink-0" />
        </p>
        {preview.title && (
          <p className="text-sm font-semibold text-foreground line-clamp-2 leading-snug mt-0.5">
            {preview.title}
          </p>
        )}
        {preview.description && (
          <p className="text-xs text-muted-foreground line-clamp-2 mt-1 leading-relaxed">
            {preview.description}
          </p>
        )}
      </div>
    </a>
  );
}

// Renders up to two preview cards for the links in a message body.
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
