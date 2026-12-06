// Save-as-download for chat media (right-click → Save on an image/video/GIF).
// The resolved URL is usually a short-lived signed storage URL, so we fetch
// it as a blob and hand the browser an object URL with a real filename —
// a plain cross-origin <a download> would be ignored and just navigate.

export type SaveableMediaKind = "image" | "video";

const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
};

function extensionFor(contentType: string | null | undefined, kind?: SaveableMediaKind): string {
  const mime = (contentType || "").split(";")[0].trim().toLowerCase();
  return MIME_EXTENSIONS[mime] || (kind === "video" ? "mp4" : "png");
}

function sanitizeFilename(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
}

/**
 * Best download filename for a media URL: the last path segment when it
 * already looks like a file name, otherwise a generated name with an
 * extension inferred from the response content type (or the media kind).
 */
export function mediaFilenameFromUrl(
  url: string,
  contentType?: string | null,
  kind?: SaveableMediaKind,
): string {
  const ext = extensionFor(contentType, kind);

  // Blob previews (optimistic local uploads) have no meaningful path.
  if (url.startsWith("blob:")) {
    return `media-${Date.now()}.${ext}`;
  }

  let segment = "";
  try {
    segment = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
  } catch {
    segment = "";
  }
  segment = sanitizeFilename(segment);

  if (/\.[a-z0-9]{2,5}$/i.test(segment) && segment.replace(/\.[a-z0-9]{2,5}$/i, "").trim()) {
    return segment;
  }
  const base = segment.replace(/\.[a-z0-9]{2,5}$/i, "").trim() || "media";
  return `${base}.${ext}`;
}

/**
 * Download a media URL to the user's device. Returns false when the fetch
 * path fails (e.g. storage CORS) so the caller can fall back to opening
 * the URL in a new tab, where the browser's own Save applies.
 */
export async function downloadMediaFile(url: string, kind?: SaveableMediaKind): Promise<boolean> {
  try {
    const response = await fetch(url);
    if (!response.ok) return false;
    const blob = await response.blob();
    const filename = mediaFilenameFromUrl(
      url,
      blob.type || response.headers.get("content-type"),
      kind,
    );
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Revoke late enough that the browser has taken the blob reference.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
    return true;
  } catch {
    return false;
  }
}
