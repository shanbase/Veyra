import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { signChatUrl } from "@/lib/media/mediaUrl";

interface MediaLightboxesProps {
  lightboxImages: string[];
  lightboxIndex: number;
  onLightboxIndexChange: (index: number | ((prev: number) => number)) => void;
  onCloseImages: () => void;
  videoLightboxUrl: string | null;
  onCloseVideo: () => void;
}

// Sizes the video element from its real dimensions once metadata arrives.
// Relying on intrinsic sizing alone leaves a small/black default box in
// some browsers until (or unless) the metadata resize paints.
function VideoLightboxPlayer({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setSrc(null);
    setBox(null);
    setFailed(false);
    signChatUrl(url)
      .then((signed) => {
        if (!cancelled) setSrc(signed || url);
      })
      .catch(() => {
        if (!cancelled) setSrc(url);
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  const handleMetadata = (event: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = event.currentTarget;
    if (!video.videoWidth || !video.videoHeight) return;
    const maxW = window.innerWidth * 0.95;
    const maxH = window.innerHeight * 0.85;
    const scale = Math.min(maxW / video.videoWidth, maxH / video.videoHeight);
    setBox({
      width: Math.round(video.videoWidth * scale),
      height: Math.round(video.videoHeight * scale),
    });
  };

  if (failed) {
    return (
      <div className="flex h-[50vh] w-full items-center justify-center text-sm text-white/70">
        Video unavailable
      </div>
    );
  }

  return (
    <div className="relative flex h-[85vh] w-full items-center justify-center">
      {src && (
        <video
          key={src}
          src={src}
          controls
          autoPlay
          playsInline
          preload="auto"
          onLoadedMetadata={handleMetadata}
          onError={() => setFailed(true)}
          style={box ?? undefined}
          className={`max-h-full max-w-full rounded-lg bg-black object-contain transition-opacity duration-200 ${
            box ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
    </div>
  );
}

export function MediaLightboxes({
  lightboxImages,
  lightboxIndex,
  onLightboxIndexChange,
  onCloseImages,
  videoLightboxUrl,
  onCloseVideo,
}: MediaLightboxesProps) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const activeImage = lightboxImages[lightboxIndex];
  return (
    <>
      <Dialog open={lightboxImages.length > 0} onOpenChange={onCloseImages}>
        <DialogContent className="max-w-[95vw] max-h-[95vh] p-0 bg-black/95 border-none [&>button.absolute]:hidden">
          <div className="relative flex items-center justify-center min-h-[50vh]">
            <Button
              size="icon"
              variant="ghost"
              className="absolute top-2 right-2 z-10 text-white hover:bg-white/20"
              onClick={onCloseImages}
            >
              <X className="h-6 w-6" />
            </Button>

            {lightboxImages.length > 1 && (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 text-white/80 text-sm bg-black/50 px-3 py-1 rounded-full">
                {lightboxIndex + 1} / {lightboxImages.length}
              </div>
            )}

            {lightboxImages.length > 1 && (
              <Button
                size="icon"
                variant="ghost"
                className="absolute left-2 text-white hover:bg-white/20 h-12 w-12"
                onClick={() => onLightboxIndexChange((prev) => (prev - 1 + lightboxImages.length) % lightboxImages.length)}
              >
                <ChevronLeft className="h-8 w-8" />
              </Button>
            )}

            {activeImage && (
              <img
                key={activeImage}
                src={activeImage}
                alt={`Image ${lightboxIndex + 1}`}
                onLoad={() => setLoadedSrc(activeImage)}
                className={`max-w-full max-h-[85vh] object-contain transition-opacity duration-200 ${loadedSrc === activeImage ? "opacity-100" : "invisible opacity-0"}`}
              />
            )}

            {lightboxImages.length > 1 && (
              <Button
                size="icon"
                variant="ghost"
                className="absolute right-2 text-white hover:bg-white/20 h-12 w-12"
                onClick={() => onLightboxIndexChange((prev) => (prev + 1) % lightboxImages.length)}
              >
                <ChevronRight className="h-8 w-8" />
              </Button>
            )}

            {lightboxImages.length > 1 && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2">
                {lightboxImages.map((url, idx) => (
                  <button
                    key={idx}
                    onClick={() => onLightboxIndexChange(idx)}
                    className={`w-12 h-12 rounded overflow-hidden border-2 transition-all ${
                      idx === lightboxIndex ? 'border-white scale-110' : 'border-transparent opacity-60 hover:opacity-100'
                    }`}
                  >
                    <img src={url} alt="" className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!videoLightboxUrl} onOpenChange={onCloseVideo}>
        <DialogContent className="max-w-[95vw] max-h-[95vh] p-0 bg-black/95 border-none [&>button.absolute]:hidden">
          <div className="relative">
            <Button
              size="icon"
              variant="ghost"
              className="absolute top-2 right-2 z-10 text-white hover:bg-white/20"
              onClick={onCloseVideo}
            >
              <X className="h-6 w-6" />
            </Button>
            {videoLightboxUrl && <VideoLightboxPlayer url={videoLightboxUrl} />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
