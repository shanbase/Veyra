import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "@/hooks/use-toast";
import { Loader2, Settings, ImagePlus, Trash2, AlertTriangle } from "lucide-react";
import {
  updateServer, deleteServer, type ServerDetail,
} from "@/lib/chat/servers";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface ServerSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: ServerDetail;
  onUpdated: () => void;
  onDeleted?: () => void;
}

export function ServerSettingsDialog({ open, onOpenChange, detail, onUpdated, onDeleted }: ServerSettingsDialogProps) {
  const [name, setName] = useState(detail.server.name);
  const [iconUrl, setIconUrl] = useState<string | null>(detail.server.icon_url);
  const [iconPreview, setIconPreview] = useState<string | null>(detail.server.icon_url);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setName(detail.server.name);
    setIconUrl(detail.server.icon_url);
    setIconPreview(detail.server.icon_url);
  }, [detail, open]);

  const handleIconPick = async (file: File | undefined) => {
    if (!file) return;
    setIconPreview(URL.createObjectURL(file));
    try {
      const compressed = await compressImageForUpload(file);
      const ext = compressed.name.split(".").pop() || "webp";
      const fileName = `server-icons/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const url = await uploadChatMedia("chat-images", fileName, compressed);
      setIconUrl(url);
    } catch (error: any) {
      toast({ title: "Icon upload failed", description: error.message, variant: "destructive" });
      setIconPreview(detail.server.icon_url);
    }
  };

  const handleSave = async () => {
    const clean = name.trim();
    if (!clean || saving) return;
    setSaving(true);
    try {
      await updateServer(detail.server.id, {
        name: clean,
        icon_url: iconUrl !== detail.server.icon_url ? iconUrl : undefined,
      });
      toast({ title: "Server updated" });
      onUpdated();
      onOpenChange(false);
    } catch (error: any) {
      toast({ title: "Couldn't update server", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteServer(detail.server.id);
      toast({ title: "Server deleted" });
      setConfirmDelete(false);
      onOpenChange(false);
      onDeleted?.();
    } catch (error: any) {
      toast({ title: "Couldn't delete server", description: error.message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings className="h-5 w-5" />
              Server Settings
            </DialogTitle>
            <DialogDescription>
              {detail.is_owner ? "You own this server." : "Server overview."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-server-name">Server name</Label>
              <Input
                id="edit-server-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                disabled={!detail.is_owner}
              />
            </div>

            {detail.is_owner && (
              <div className="space-y-1.5">
                <Label>Server icon</Label>
                <div className="flex items-center gap-3">
                  <label className="relative h-16 w-16 rounded-2xl bg-sidebar-accent overflow-hidden border border-border flex items-center justify-center cursor-pointer hover:border-primary/50 transition-colors">
                    {iconPreview ? (
                      <img src={iconPreview} alt="Server icon" className="h-full w-full object-cover" />
                    ) : (
                      <ImagePlus className="h-6 w-6 text-muted-foreground" />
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
                      className="text-destructive"
                      onClick={() => { setIconUrl(null); setIconPreview(null); }}
                    >
                      <Trash2 className="h-4 w-4 mr-1" /> Remove
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-lg border border-border p-3 space-y-2">
              <p className="text-sm font-medium">Members ({detail.members.length})</p>
              <div className="flex flex-wrap gap-1.5">
                {detail.members.slice(0, 12).map((m) => (
                  <span key={m.user_id} className="inline-flex items-center gap-1.5 rounded-full bg-sidebar-accent px-2 py-0.5 text-xs">
                    <Avatar className="h-4 w-4">
                      <AvatarImage src={m.avatar_url || undefined} />
                      <AvatarFallback className="text-[8px]">{(m.display_name || m.username)[0]?.toUpperCase()}</AvatarFallback>
                    </Avatar>
                    {m.nickname || m.display_name || m.username}
                    {detail.server.owner_id === m.user_id && <span className="text-amber-500">★</span>}
                  </span>
                ))}
                {detail.members.length > 12 && (
                  <span className="text-xs text-muted-foreground px-1">+{detail.members.length - 12} more</span>
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="sm:justify-between">
            {detail.is_owner ? (
              <Button variant="destructive" onClick={() => setConfirmDelete(true)} disabled={saving}>
                <Trash2 className="h-4 w-4 mr-1" /> Delete Server
              </Button>
            ) : <span />}
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Close</Button>
              {detail.is_owner && (
                <Button onClick={handleSave} disabled={saving || !name.trim()}>
                  {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Save
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Delete {detail.server.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the server, all channels, and all messages. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Delete Server
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
