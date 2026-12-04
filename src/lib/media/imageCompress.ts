// Client-side image compression for chat uploads.
// Goal: never upload raw multi-MB originals. Re-encode to WebP (with AVIF
// attempt where supported) and downscale oversized images.
// Uses Web Worker when available for non-blocking compression.

const MAX_DIMENSION = 1920; // px on the longest edge
const TARGET_QUALITY = 0.82;
// If the encoded output isn't meaningfully smaller than the original, keep the original.
const MIN_SAVINGS_RATIO = 0.9;
// Below this size the decode+encode cost exceeds the upload time it saves —
// send the file as-is. Keeps images feeling instant; only files big enough
// to matter on slow connections get re-encoded.
const SKIP_COMPRESS_UNDER_BYTES = 20 * 1024 * 1024;
// AVIF encoding is CPU-heavy (canvas.toBlob can take seconds on large images).
// Only attempt it when the file is big enough that the extra savings pay for
// the wait; everything else goes straight to WebP.
const AVIF_MIN_BYTES = 1.5 * 1024 * 1024;

const SKIP_MIME = new Set([
  "image/gif", // animated frames would be lost
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

let avifSupportPromise: Promise<boolean> | null = null;
function supportsAvifEncode(): Promise<boolean> {
  if (avifSupportPromise) return avifSupportPromise;
  avifSupportPromise = new Promise((resolve) => {
    try {
      const c = document.createElement("canvas");
      c.width = 2;
      c.height = 2;
      c.toBlob(
        (b) => resolve(!!b && b.type === "image/avif"),
        "image/avif",
        0.8,
      );
    } catch {
      resolve(false);
    }
  });
  return avifSupportPromise;
}

async function loadBitmap(file: File): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  close: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(file);
    return {
      width: bmp.width,
      height: bmp.height,
      draw: (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h),
      close: () => bmp.close?.(),
    };
  }
  const url = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = url;
  });
  return {
    width: img.naturalWidth,
    height: img.naturalHeight,
    draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    close: () => URL.revokeObjectURL(url),
  };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

// Web Worker compression (off main thread)
let compressionWorker: Worker | null = null;
let workerId = 0;
const workerCallbacks = new Map<number, { resolve: (result: { file: File; compressed: boolean }) => void; reject: (error: Error) => void }>();

function getWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (!compressionWorker) {
    try {
      compressionWorker = new Worker(new URL("./imageCompress.worker.ts", import.meta.url), { type: "module" });
      compressionWorker.onmessage = (e) => {
        const { id, file, compressed } = e.data;
        const callback = workerCallbacks.get(id);
        if (callback) {
          workerCallbacks.delete(id);
          callback.resolve({ file, compressed });
        }
      };
      compressionWorker.onerror = (error) => {
        console.error("Compression worker error:", error);
        // Reject all pending callbacks
        workerCallbacks.forEach((cb) => cb.reject(new Error("Worker error")));
        workerCallbacks.clear();
      };
    } catch (error) {
      console.error("Failed to create compression worker:", error);
      return null;
    }
  }
  return compressionWorker;
}

const WORKER_JOB_TIMEOUT_MS = 30_000;

async function compressWithWorker(file: File): Promise<{ file: File; compressed: boolean }> {
  const worker = getWorker();
  if (!worker) throw new Error("Worker not available");

  return new Promise((resolve, reject) => {
    const id = ++workerId;
    // A stalled decode/canvas job must not hang the send forever — time out
    // and let the caller fall back to main-thread compression.
    const timer = setTimeout(() => {
      if (workerCallbacks.delete(id)) reject(new Error("Compression timed out"));
    }, WORKER_JOB_TIMEOUT_MS);
    workerCallbacks.set(id, {
      resolve: (result) => { clearTimeout(timer); resolve(result); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    worker.postMessage({ file, id });
  });
}

// Fallback: main thread compression
async function compressOnMainThread(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  if (SKIP_MIME.has(file.type)) return file;
  if (file.size < SKIP_COMPRESS_UNDER_BYTES) return file;

  try {
    const bmp = await loadBitmap(file);
    try {
      const scale = Math.min(1, MAX_DIMENSION / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) return file;
      bmp.draw(ctx, w, h);

      const candidates: Array<{ type: string; ext: string }> = [];
      if (file.size >= AVIF_MIN_BYTES && (await supportsAvifEncode())) {
        candidates.push({ type: "image/avif", ext: "avif" });
      }
      candidates.push({ type: "image/webp", ext: "webp" });

      let best: { blob: Blob; ext: string } | null = null;
      for (const c of candidates) {
        const blob = await canvasToBlob(canvas, c.type, TARGET_QUALITY);
        if (blob && blob.type === c.type) {
          if (!best || blob.size < best.blob.size) {
            best = { blob, ext: c.ext };
          }
          if (c.type === "image/avif") break;
        }
      }

      if (!best) return file;
      if (best.blob.size >= file.size * MIN_SAVINGS_RATIO) return file;

      const baseName = file.name.replace(/\.[^.]+$/, "");
      return new File([best.blob], `${baseName}.${best.ext}`, {
        type: best.blob.type,
        lastModified: Date.now(),
      });
    } finally {
      bmp.close();
    }
  } catch {
    return file;
  }
}

// Main export: uses worker if available, falls back to main thread
export async function compressImageForUpload(file: File): Promise<File> {
  // Skip non-images and small files quickly
  if (!file.type.startsWith("image/")) return file;
  if (SKIP_MIME.has(file.type)) return file;
  if (file.size < SKIP_COMPRESS_UNDER_BYTES) return file;

  // Try worker first
  try {
    const result = await compressWithWorker(file);
    return result.file;
  } catch {
    // Fallback to main thread
    return compressOnMainThread(file);
  }
}

// Pre-compression: start compression in background when file is selected
export function preCompressImage(file: File): Promise<File> {
  return compressImageForUpload(file);
}
