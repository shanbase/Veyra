import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { Loader2, ImagePlus, Trash2, CalendarDays } from "lucide-react";
import {
  updateServer, type ServerDetail,
} from "@/lib/chat/servers";
import { useAuth } from "@/hooks/useAuth";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { cn } from "@/lib/utils";

/** Fill-friendly signed <img> — hides alt text until the bitmap is ready. */
function SignedFillImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const signed = useSignedChatUrl(src);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { setLoaded(false); }, [signed]);

  if (!signed) {
    return <span aria-hidden="true" className="absolute inset-0 animate-pulse bg-muted/40" />;
  }

  return (
    <>
      {!loaded && <span aria-hidden="true" className="absolute inset-0 animate-pulse bg-muted/40" />}
      <img
        src={signed}
        alt={alt}
        onLoad={() => setLoaded(true)}
        className={cn(className, loaded ? "opacity-100" : "invisible opacity-0")}
      />
    </>
  );
}

interface OverviewSectionProps {
  detail: ServerDetail;
  onChanged: () => void;
  canManage?: boolean;
}

export function OverviewSection({ detail, onChanged, canManage }: OverviewSectionProps) {
  const { user } = useAuth();
  const server = detail.server;
  const canEdit = !!canManage;
  const [name, setName] = useState(server.name);
  const [iconUrl, setIconUrl] = useState<string | null>(server.icon_url);
  const [iconPreview, setIconPreview] = useState<string | null>(server.icon_url);
  const [bannerUrl, setBannerUrl] = useState<string | null>(server.banner_url);
  const [bannerPreview, setBannerPreview] = useState<string | null>(server.banner_url);
  const [saving, setSaving] = useState(false);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const dirty =
    name.trim() !== server.name ||
    iconUrl !== server.icon_url ||
    bannerUrl !== server.banner_url;

  const uploadFor = async (file: File, folder: string) => {
    const compressed = await compressImageForUpload(file);
    const ext = compressed.name.split(".").pop() || "webp";
    // chat-upload requires <user_id>/<scope>/<file>; 'global' keeps server
    // art world-readable like Discord CDN links.
    const fileName = `${user?.id}/global/${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
    return uploadChatMedia("chat-images", fileName, compressed);
  };

  const handleIconPick = async (file: File | undefined) => {
    if (!file) return;
    setIconPreview(URL.createObjectURL(file));
    try {
      setIconUrl(await uploadFor(file, "server-icons"));
    } catch (error: any) {
      toast({ title: "Icon upload failed", description: error.message, variant: "destructive" });
      setIconPreview(server.icon_url);
    }
  };

  const handleBannerPick = async (file: File | undefined) => {
    if (!file) return;
    setBannerPreview(URL.createObjectURL(file));
    try {
      setBannerUrl(await uploadFor(file, "server-banners"));
    } catch (error: any) {
      toast({ title: "Banner upload failed", description: error.message, variant: "destructive" });
      setBannerPreview(server.banner_url);
    }
  };

  const handleSave = async () => {
    const clean = name.trim();
    if (!clean || saving) return;
    setSaving(true);
    try {
      await updateServer(server.id, {
        name: clean,
        icon_url: iconUrl !== server.icon_url ? iconUrl : undefined,
        banner_url: bannerUrl !== server.banner_url ? bannerUrl : undefined,
      });
      toast({ title: "Server updated" });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't update server", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Server Overview</h2>
        <p className="text-sm text-muted-foreground mt-0.5">
          {canEdit ? "Customize your server's name, icon and banner." : "This server's public profile."}
        </p>
      </div>

      {/* Banner preview */}
      <div className="relative h-36 rounded-xl overflow-hidden border border-border bg-sidebar-accent">
        {bannerPreview ? (
          <SignedFillImage src={bannerPreview} alt="Server banner" className="h-full w-full object-cover" />
        ) : (
          <div className="h-full w-full bg-gradient-to-r from-primary/20 via-primary/10 to-transparent" />
        )}
        {canEdit && (
          <button
            type="button"
            onClick={() => bannerInputRef.current?.click()}
            className="absolute bottom-3 right-3 rounded-lg bg-black/60 px-3 py-1.5 text-xs font-medium text-white hover:bg-black/80 transition-colors"
          >
            {bannerUrl ? "Change Banner" : "Upload Banner"}
          </button>
        )}
        <input
          ref={bannerInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleBannerPick(e.target.files?.[0])}
        />
      </div>

      <div className="flex items-end gap-4">
        <div className="space-y-1.5 flex-1">
          <Label htmlFor="server-name">Server Name</Label>
          <Input
            id="server-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={100}
            disabled={!canEdit}
          />
        </div>
        {canEdit && (
          <div className="space-y-1.5">
            <Label>Server Icon</Label>
            <div className="flex items-center gap-2">
              <label className="relative h-14 w-14 rounded-2xl bg-sidebar-accent overflow-hidden border border-border flex items-center justify-center cursor-pointer hover:border-primary/50 transition-colors">
                {iconPreview ? (
                  <SignedFillImage src={iconPreview} alt="Server icon" className="h-full w-full object-cover" />
                ) : (
                  <ImagePlus className="h-5 w-5 text-muted-foreground" />
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleIconPick(e.target.files?.[0])}
                />
              </label>
              {iconUrl && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive h-14"
                  onClick={() => { setIconUrl(null); setIconPreview(null); }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      {bannerUrl && canEdit && (
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive -mt-3"
          onClick={() => { setBannerUrl(null); setBannerPreview(null); }}
        >
          <Trash2 className="h-4 w-4 mr-1" /> Remove banner
        </Button>
      )}

      <div className="rounded-lg border border-border p-3 flex items-center gap-3">
        <CalendarDays className="h-4 w-4 text-muted-foreground flex-shrink-0" />
        <div className="text-sm">
          <p className="text-muted-foreground">Server created</p>
          <p className="font-medium">
            {server.created_at ? new Date(server.created_at).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : "—"}
          </p>
        </div>
      </div>

      {canEdit && (
        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saving || !dirty || !name.trim()}>
            {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Save Changes
          </Button>
        </div>
      )}
    </div>
  );
}
