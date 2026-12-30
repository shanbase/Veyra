import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, Sticker as StickerIcon, Trash2, ImagePlus, Copy, Search } from "lucide-react";
import {
  listServerStickers, createServerSticker, deleteServerSticker,
  type ServerSticker,
} from "@/lib/chat/servers";
import { useAuth } from "@/hooks/useAuth";
import { useExpressions } from "@/lib/chat/expressionsStore";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";

interface StickerSectionProps {
  serverId: string;
  canManage: boolean;
}

export function StickerSection({ serverId, canManage }: StickerSectionProps) {
  const { user } = useAuth();
  const [stickers, setStickers] = useState<ServerSticker[]>([]);
  const [stickerQuery, setStickerQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ServerSticker | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setStickers(await listServerStickers(serverId));
    } catch { void 0; } finally {
      setLoading(false);
    }
  }, [serverId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const resetUpload = () => {
    setName("");
    setFile(null);
    setPreview(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFile = (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const handleUpload = async () => {
    const cleanName = name.trim().toLowerCase().replace(/\s+/g, "_");
    if (!file || !cleanName || uploading) return;
    setUploading(true);
    try {
      const compressed = await compressImageForUpload(file);
      const ext = compressed.name.split(".").pop() || "webp";
      const fileName = `${user?.id}/global/server-stickers/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const url = await uploadChatMedia("chat-images", fileName, compressed);
      await createServerSticker(serverId, cleanName, url);
      toast({ title: `Sticker "${cleanName}" created — send it from the sticker picker in any chat` });
      resetUpload();
      setUploadOpen(false);
      useExpressions.getState().invalidate();
      void useExpressions.getState().ensureLoaded(user?.id ?? null);
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't create sticker", description: error.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteServerSticker(deleteTarget.id);
      toast({ title: `:${deleteTarget.name}: deleted` });
      setDeleteTarget(null);
      useExpressions.getState().invalidate();
      void useExpressions.getState().ensureLoaded(user?.id ?? null);
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't delete sticker", description: error.message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const filteredStickers = stickerQuery.trim()
    ? stickers.filter((s) => s.name.toLowerCase().includes(stickerQuery.trim().toLowerCase()))
    : stickers;

  const copyName = async (stickerName: string) => {
    try {
      await navigator.clipboard.writeText(`:${stickerName}:`);
      toast({ title: `Copied :${stickerName}:` });
    } catch {
      toast({ title: "Couldn't copy", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Stickers</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Large expression images for this server. Members can send them in any chat — DMs, groups, global — from the emoji picker&apos;s Stickers tab.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={() => { resetUpload(); setUploadOpen(true); }}>
            <StickerIcon className="h-4 w-4 mr-1" /> Upload Sticker
          </Button>
        )}
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={stickerQuery}
          onChange={(e) => setStickerQuery(e.target.value)}
          placeholder="Search stickers"
          className="h-9 bg-muted/70 border-transparent pl-9"
          aria-label="Search stickers"
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filteredStickers.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-12 text-center">
          <StickerIcon className="h-8 w-8 text-muted-foreground/50 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">
            {stickerQuery.trim() ? `No stickers match “${stickerQuery.trim()}”.` : "No stickers yet."}
          </p>
          {canManage && !stickerQuery.trim() && <p className="text-xs text-muted-foreground/70 mt-1">Upload your first sticker to get started.</p>}
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
          {filteredStickers.map((sticker) => (
            <div
              key={sticker.id}
              className="group relative rounded-xl border border-white/10 bg-white/[0.02] p-2 flex flex-col items-center gap-1 hover:border-brand/40 hover:bg-white/[0.04] transition-colors"
            >
              <SignedChatImage src={sticker.url} alt={`:${sticker.name}:`} className="h-20 w-20 object-contain" placeholderClassName="h-20 w-20" />
              <p className="text-[10px] text-muted-foreground truncate w-full text-center">:{sticker.name}:</p>
              <div className="absolute inset-0 rounded-lg bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1">
                <button
                  type="button"
                  onClick={() => copyName(sticker.name)}
                  className="h-7 w-7 rounded-md bg-white/10 hover:bg-white/20 flex items-center justify-center"
                  aria-label={`Copy :${sticker.name}:`}
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(sticker)}
                    className="h-7 w-7 rounded-md bg-white/10 hover:bg-destructive/60 flex items-center justify-center"
                    aria-label={`Delete :${sticker.name}:`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={uploadOpen} onOpenChange={(o) => { if (!uploading) { setUploadOpen(o); if (!o) resetUpload(); } }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <StickerIcon className="h-5 w-5" /> Upload Sticker
            </DialogTitle>
            <DialogDescription>
              PNG, JPG or GIF. Stickers render large (up to 220px wide) — an image around 256px works best.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="sticker-name">Name</Label>
              <Input
                id="sticker-name"
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_\s-]/g, "").replace(/[\s-]+/g, "_"))}
                placeholder="e.g. dance_party"
                maxLength={32}
                className="font-mono"
              />
              {name && (
                <p className="text-[11px] text-muted-foreground">
                  Usage: <code className="bg-muted px-1 rounded">:{name.trim().toLowerCase().replace(/[\s-]+/g, "_")}:</code>
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Image</Label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full h-28 rounded-lg border-2 border-dashed border-border hover:border-primary/50 bg-sidebar/30 flex flex-col items-center justify-center gap-1.5 transition-colors"
              >
                {preview ? (
                  <img src={preview} alt="Sticker preview" className="h-20 w-20 object-contain" />
                ) : (
                  <>
                    <ImagePlus className="h-6 w-6 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">Click to choose an image</span>
                  </>
                )}
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { resetUpload(); setUploadOpen(false); }} disabled={uploading}>
              Cancel
            </Button>
            <Button onClick={handleUpload} disabled={uploading || !file || !name.trim()}>
              {uploading && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Upload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete :{deleteTarget?.name}:?</AlertDialogTitle>
            <AlertDialogDescription>
              Messages that already used this sticker will show a broken image instead.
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
              Delete Sticker
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
