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
    <Card className="glass flex h-full flex-col">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ImageIcon className="h-5 w-5 text-brand" />
          Profile Banner
        </CardTitle>
        <CardDescription>Shown at the top of your profile</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <div
          className={`relative w-full aspect-[2/1] rounded-xl overflow-hidden border border-white/10 bg-white/[0.02] transition-opacity ${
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
        <div className="mt-3 text-xs leading-relaxed text-muted-foreground">
          <p>2:1 crop · GIFs stay animated · MP4/WebM up to 5s, muted · max {MAX_UPLOAD_SIZE_LABEL}</p>
          {cooldownLabel ? (
            <p className="mt-1 text-amber-500">Available again in {cooldownLabel}</p>
          ) : (
            <p className="mt-1">{cooldownHint}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
