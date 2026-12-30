import type { RefObject } from "react";
import { Camera, Image as ImageIcon, User } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MAX_UPLOAD_SIZE_LABEL } from "@/lib/media/uploadLimits";

interface AvatarCardProps {
  avatarUrl: string | null;
  username: string;
  uploading: boolean;
  /** Formatted cooldown label, or null when the avatar can be changed now. */
  cooldownLabel: string | null;
  cooldownHint: string;
  inputRef: RefObject<HTMLInputElement>;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onPick: () => void;
}

export function AvatarCard({ avatarUrl, username, uploading, cooldownLabel, cooldownHint, inputRef, onFileChange, onPick }: AvatarCardProps) {
  const locked = !!cooldownLabel;
  return (
    <Card className="glass flex h-full flex-col">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Camera className="h-5 w-5 text-brand" />
          Profile Picture
        </CardTitle>
        <CardDescription>Click your avatar to change it</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-center">
        <div className="flex items-center gap-6">
          <div className="relative">
            <Avatar
              className={`h-24 w-24 transition-opacity ${
                locked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:opacity-80"
              }`}
              onClick={() => !locked && onPick()}
            >
              <AvatarImage src={avatarUrl || undefined} />
              <AvatarFallback className="text-2xl">
                {username?.[0]?.toUpperCase() || <User className="h-10 w-10" />}
              </AvatarFallback>
            </Avatar>
            {uploading && (
              <div className="absolute inset-0 flex items-center justify-center bg-background/50 rounded-full">
                <div className="animate-spin h-6 w-6 border-2 border-primary border-t-transparent rounded-full" />
              </div>
            )}
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              onChange={onFileChange}
              className="hidden"
            />
          </div>
          <div className="text-sm text-muted-foreground">
            <p>Crop &amp; zoom before saving · max {MAX_UPLOAD_SIZE_LABEL}</p>
            {cooldownLabel ? (
              <p className="text-amber-500 mt-1">Available again in {cooldownLabel}</p>
            ) : (
              <p className="mt-1">{cooldownHint}</p>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
