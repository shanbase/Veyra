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

export function mediaFilenameFromUrl(
  url: string,
  contentType?: string | null,
  kind?: SaveableMediaKind,
): string {
  const ext = extensionFor(contentType, kind);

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
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
    return true;
  } catch {
    return false;
  }
}
