// Web Worker for image compression
// Runs canvas operations off the main thread to keep UI responsive

const MAX_DIMENSION = 1920;
const TARGET_QUALITY = 0.82;
const MIN_SAVINGS_RATIO = 0.9;
const SKIP_COMPRESS_UNDER_BYTES = 20 * 1024 * 1024;
const AVIF_MIN_BYTES = 1.5 * 1024 * 1024;

const SKIP_MIME = new Set([
  "image/gif",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

let avifSupportPromise = null;

function supportsAvifEncode() {
  if (avifSupportPromise) return avifSupportPromise;
  avifSupportPromise = new Promise((resolve) => {
    try {
      const c = new OffscreenCanvas(2, 2);
      c.convertToBlob({ type: "image/avif", quality: 0.8 })
        .then((blob) => resolve(blob.type === "image/avif"))
        .catch(() => resolve(false));
    } catch {
      resolve(false);
    }
  });
  return avifSupportPromise;
}

async function loadBitmap(file) {
  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(file);
    return {
      width: bmp.width,
      height: bmp.height,
      bitmap: bmp,
    };
  }
  const url = URL.createObjectURL(file);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = url;
  });
  return {
    width: img.naturalWidth,
    height: img.naturalHeight,
    image: img,
    url,
  };
}

async function compressImage(file) {
  if (!file.type.startsWith("image/")) return { file, compressed: false };
  if (SKIP_MIME.has(file.type)) return { file, compressed: false };
  if (file.size < SKIP_COMPRESS_UNDER_BYTES) return { file, compressed: false };

  try {
    const bmp = await loadBitmap(file);
    try {
      const scale = Math.min(1, MAX_DIMENSION / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const h = Math.max(1, Math.round(bmp.height * scale));

      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) return { file, compressed: false };

      if (bmp.bitmap) {
        ctx.drawImage(bmp.bitmap, 0, 0, w, h);
      } else {
        ctx.drawImage(bmp.image, 0, 0, w, h);
      }

      const candidates = [];
      if (file.size >= AVIF_MIN_BYTES && (await supportsAvifEncode())) {
        candidates.push({ type: "image/avif", ext: "avif" });
      }
      candidates.push({ type: "image/webp", ext: "webp" });

      let best = null;
      for (const c of candidates) {
        const blob = await canvas.convertToBlob({ type: c.type, quality: TARGET_QUALITY });
        if (blob.type === c.type) {
          if (!best || blob.size < best.blob.size) {
            best = { blob, ext: c.ext };
          }
          if (c.type === "image/avif") break;
        }
      }

      if (!best) return { file, compressed: false };
      if (best.blob.size >= file.size * MIN_SAVINGS_RATIO) return { file, compressed: false };

      const baseName = file.name.replace(/\.[^.]+$/, "");
      const compressedFile = new File([best.blob], `${baseName}.${best.ext}`, {
        type: best.blob.type,
        lastModified: Date.now(),
      });

      return { file: compressedFile, compressed: true };
    } finally {
      if (bmp.bitmap) bmp.bitmap.close();
      if (bmp.url) URL.revokeObjectURL(bmp.url);
    }
  } catch (error) {
    return { file, compressed: false, error: error.message };
  }
}

self.onmessage = async (e) => {
  const { file, id } = e.data;
  const result = await compressImage(file);
  self.postMessage({ id, ...result });
};
