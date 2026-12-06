import { useRef, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { Loader2, Server, ImagePlus, X } from "lucide-react";
import { createServer, type ServerSummary } from "@/lib/chat/servers";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import { useAuth } from "@/hooks/useAuth";

interface CreateServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (serverId: string, channelId: string | null, server?: ServerSummary) => void;
}

export function CreateServerDialog({ open, onOpenChange, onCreated }: CreateServerDialogProps) {
  const { user } = useAuth();
  const [name, setName] = useState("");
  const [iconUrl, setIconUrl] = useState<string | null>(null);
  const [iconPreview, setIconPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [creating, setCreating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setName("");
    setIconUrl(null);
    setIconPreview(null);
  };

  const handleIconPick = async (file: File | undefined) => {
    if (!file) return;
    setIconPreview(URL.createObjectURL(file));
    setUploading(true);
    try {
      if (!user?.id) throw new Error("Sign in to upload a server icon");
      const compressed = await compressImageForUpload(file);
      const ext = compressed.name.split(".").pop() || "webp";
      // chat-upload requires <user_id>/<scope>/<file>; match OverviewSection.
      const fileName = `${user.id}/global/server-icons/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const url = await uploadChatMedia("chat-images", fileName, compressed);
      setIconUrl(url);
    } catch (error: any) {
      toast({ title: "Icon upload failed", description: error.message, variant: "destructive" });
      setIconPreview(null);
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async () => {
    const clean = name.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      const result = await createServer(clean, iconUrl);
      toast({ title: "Server created" });
      onOpenChange(false);
      reset();
      onCreated(result.server_id, result.channel_id, result.server as ServerSummary | undefined);
    } catch (error: any) {
      toast({ title: "Couldn't create server", description: error.message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Server className="h-5 w-5" />
            Create your server
          </DialogTitle>
          <DialogDescription>
            Your server is where you and your friends hang out. Create channels for different topics.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="server-name">Server name</Label>
            <Input
              id="server-name"
              placeholder="My Server"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label>Server icon</Label>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="relative h-16 w-16 rounded-2xl bg-sidebar-accent overflow-hidden border border-border flex items-center justify-center hover:border-primary/50 transition-colors"
              >
                {iconPreview ? (
                  <img src={iconPreview} alt="Server icon" className="h-full w-full object-cover" />
                ) : (
                  <ImagePlus className="h-6 w-6 text-muted-foreground" />
                )}
                {uploading && (
                  <div className="absolute inset-0 bg-background/60 flex items-center justify-center">
                    <Loader2 className="h-5 w-5 animate-spin" />
                  </div>
                )}
              </button>
              <div className="text-xs text-muted-foreground space-y-1">
                <p>PNG, JPG or GIF up to 50MB.</p>
                {iconPreview && (
                  <button
                    type="button"
                    className="text-destructive hover:underline inline-flex items-center gap-1"
                    onClick={() => { setIconPreview(null); setIconUrl(null); }}
                  >
                    <X className="h-3 w-3" /> Remove
                  </button>
                )}
              </div>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleIconPick(e.target.files?.[0])}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={creating}>
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={!name.trim() || creating || uploading}>
            {creating && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Create Server
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
