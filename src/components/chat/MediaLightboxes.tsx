import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

interface MediaLightboxesProps {
  lightboxImages: string[];
  lightboxIndex: number;
  onLightboxIndexChange: (index: number | ((prev: number) => number)) => void;
  onCloseImages: () => void;
  videoLightboxUrl: string | null;
  onCloseVideo: () => void;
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
      {/* Lightbox for viewing images */}
      <Dialog open={lightboxImages.length > 0} onOpenChange={onCloseImages}>
        <DialogContent className="max-w-[95vw] max-h-[95vh] p-0 bg-black/95 border-none">
          <div className="relative flex items-center justify-center min-h-[50vh]">
            {/* Close button */}
            <Button
              size="icon"
              variant="ghost"
              className="absolute top-2 right-2 z-10 text-white hover:bg-white/20"
              onClick={onCloseImages}
            >
              <X className="h-6 w-6" />
            </Button>

            {/* Image counter */}
            {lightboxImages.length > 1 && (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 text-white/80 text-sm bg-black/50 px-3 py-1 rounded-full">
                {lightboxIndex + 1} / {lightboxImages.length}
              </div>
            )}

            {/* Previous button */}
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

            {/* Main image — hidden until loaded so the alt text never shows */}
            {activeImage && (
              <img
                key={activeImage}
                src={activeImage}
                alt={`Image ${lightboxIndex + 1}`}
                onLoad={() => setLoadedSrc(activeImage)}
                className={`max-w-full max-h-[85vh] object-contain transition-opacity duration-200 ${loadedSrc === activeImage ? "opacity-100" : "invisible opacity-0"}`}
              />
            )}

            {/* Next button */}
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

            {/* Thumbnail strip */}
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

      {/* Video Lightbox */}
      <Dialog open={!!videoLightboxUrl} onOpenChange={onCloseVideo}>
        <DialogContent className="max-w-[95vw] max-h-[95vh] p-0 bg-black/95 border-none">
          <div className="relative flex items-center justify-center min-h-[50vh]">
            <Button
              size="icon"
              variant="ghost"
              className="absolute top-2 right-2 z-10 text-white hover:bg-white/20"
              onClick={onCloseVideo}
            >
              <X className="h-6 w-6" />
            </Button>
            {videoLightboxUrl && (
              <video
                src={videoLightboxUrl}
                controls
                autoPlay
                className="max-w-full max-h-[85vh] rounded-lg"
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
