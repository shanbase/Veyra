import type { RefObject } from "react";
import { Image as ImageIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MAX_UPLOAD_SIZE_LABEL } from "@/lib/media/uploadLimits";

interface BannerCardProps {
  bannerUrl: string | null;
  mediaKind: "image" | "video";
  uploading: boolean;
  /** Formatted cooldown label, or null when the banner can be changed now. */
  cooldownLabel: string | null;
  cooldownHint: string;
  inputRef: RefObject<HTMLInputElement>;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onPick: () => void;
}

export function BannerCard({ bannerUrl, mediaKind, uploading, cooldownLabel, cooldownHint, inputRef, onFileChange, onPick }: BannerCardProps) {
  const locked = !!cooldownLabel;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ImageIcon className="h-5 w-5" />
          Profile Banner
        </CardTitle>
        <CardDescription>Shown at the top of your profile</CardDescription>
      </CardHeader>
      <CardContent>
        <div
          className={`relative w-full aspect-[2/1] rounded-lg overflow-hidden border border-border bg-muted transition-opacity ${
            locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:opacity-90"
          }`}
          onClick={() => !locked && onPick()}
        >
          {bannerUrl && mediaKind === "video" ? (
            <video src={bannerUrl} autoPlay muted loop playsInline className="h-full w-full object-cover" />
          ) : bannerUrl ? (
            <img src={bannerUrl} alt="Profile banner image" className="h-full w-full object-cover" loading="lazy" />
          ) : null}
          {uploading && (
            <div className="absolute inset-0 flex items-center justify-center bg-background/50">
              <div className="animate-spin h-6 w-6 border-2 border-primary border-t-transparent rounded-full" />
            </div>
          )}
          {!bannerUrl && !uploading && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-foreground/80">
              Click to upload a banner
            </div>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/*,video/mp4,video/webm"
            onChange={onFileChange}
            className="hidden"
          />
        </div>
        <div className="text-sm text-muted-foreground mt-3">
          <p>Recommended ratio 2:1. Images can be cropped and zoomed (GIFs stay animated); MP4/WebM videos up to 5 seconds play muted on your profile.</p>
          <p>Max file size: {MAX_UPLOAD_SIZE_LABEL}</p>
          {cooldownLabel ? (
            <p className="text-amber-500 mt-1">Available again in {cooldownLabel}</p>
          ) : (
            <p className="mt-1">{cooldownHint}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
