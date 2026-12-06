import { supabase } from "@/integrations/supabase/client";
import { apiFetch } from "@/lib/api/nativeSession";

export type ChatUploadBucket = "chat-images" | "chat-videos" | "chat-voice";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The bucket API sits behind a flaky edge — a single transient reset/502
// shouldn't fail the whole send. Both steps are idempotent (prep creates no
// state, PUT overwrites the same key), so retrying is safe.
async function withUploadRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      // (error as any).noRetry marks permanent failures (4xx) — don't waste
      // attempts on those; only transient network/5xx errors get retried.
      if ((error as { noRetry?: boolean })?.noRetry) break;
      if (attempt < attempts - 1) await sleep(400 * (attempt + 1));
    }
  }
  throw lastError;
}

export async function uploadChatMedia(bucket: ChatUploadBucket, path: string, file: Blob) {
  // MediaRecorder blobs carry parameters like "audio/webm;codecs=opus" — the
  // API validates content types against a strict type/subtype pattern, so
  // strip parameters before sending (and use the same value for the PUT).
  const contentType = (file.type || "application/octet-stream").split(";")[0].trim() || "application/octet-stream";
  const signed = await withUploadRetry(async () => {
    const response = await apiFetch("/api/storage/chat-upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bucket, path, contentType, size: file.size }) });
    const body = await response.json() as { mode?: string; path?: string; token?: string; uploadUrl?: string; publicUrl?: string; error?: string };
    if (!response.ok || !body.publicUrl) {
      console.error("Chat upload prep failed:", { status: response.status, body });
      const err = new Error(body.error || `Upload prep failed (${response.status})`) as Error & { noRetry?: boolean };
      if (response.status < 500 && response.status !== 429) err.noRetry = true;
      throw err;
    }
    return body;
  });
  if (signed.mode === "bucket") {
    // Self-hosted bucket API: plain presigned PUT — no SDK needed.
    if (!signed.uploadUrl) throw new Error("Could not prepare the media upload.");
    await withUploadRetry(async () => {
      try {
        const put = await fetch(signed.uploadUrl!, {
          method: "PUT",
          body: file,
          headers: { "Content-Type": contentType },
        });
        if (!put.ok) {
          const errorText = await put.text().catch(() => "");
          console.error("Bucket upload failed:", { status: put.status, errorText });
          const err = new Error(`Upload failed (${put.status})`) as Error & { noRetry?: boolean };
          if (put.status < 500 && put.status !== 429) err.noRetry = true;
          throw err;
        }
        return;
      } catch (error) {
        // TypeError = network failure or a CORS-blocked response (the bucket
        // edge intermittently drops Access-Control-* headers). Both are
        // invisible to retry logic, so fall back to the server-side proxy
        // which performs the PUT without browser CORS.
        if (!(error instanceof TypeError)) throw error;
        console.warn("Direct bucket PUT failed (likely CORS) — retrying via API proxy.");
        const proxy = await apiFetch("/api/storage/chat-upload-put", {
          method: "POST",
          headers: {
            "Content-Type": contentType,
            "X-Upload-Bucket": bucket,
            "X-Upload-Path": path,
          },
          body: file,
        });
        if (!proxy.ok) {
          const errBody = await proxy.json().catch(() => ({})) as { error?: string };
          console.error("Proxied upload failed:", { status: proxy.status, errBody });
          const err = new Error(errBody.error || `Upload failed (${proxy.status})`) as Error & { noRetry?: boolean };
          if (proxy.status < 500 && proxy.status !== 429) err.noRetry = true;
          throw err;
        }
      }
    });
    return signed.publicUrl;
  }
  if (!signed.path || !signed.token) throw new Error("Could not prepare the media upload.");
  const { error } = await supabase.storage.from(bucket).uploadToSignedUrl(signed.path, signed.token, file, { contentType, cacheControl: "31536000, immutable" });
  if (error) {
    console.error("Supabase upload failed:", error);
    throw error;
  }
  return signed.publicUrl;
}
