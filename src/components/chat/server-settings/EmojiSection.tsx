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
import { Loader2, SmilePlus, Trash2, ImagePlus, Copy, Search } from "lucide-react";
import {
  listServerEmojis, createServerEmoji, deleteServerEmoji,
  type ServerEmoji,
} from "@/lib/chat/servers";
import { useAuth } from "@/hooks/useAuth";
import { useExpressions } from "@/lib/chat/expressionsStore";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import { SignedChatImage } from "@/components/chat/media/SignedChatImage";

interface EmojiSectionProps {
  serverId: string;
  canManage: boolean;
}

export function EmojiSection({ serverId, canManage }: EmojiSectionProps) {
  const { user } = useAuth();
  const [emojis, setEmojis] = useState<ServerEmoji[]>([]);
  const [emojiQuery, setEmojiQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ServerEmoji | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setEmojis(await listServerEmojis(serverId));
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
    const cleanName = name.trim().toLowerCase();
    if (!file || !cleanName || uploading) return;
    setUploading(true);
    try {
      const compressed = await compressImageForUpload(file);
      const ext = compressed.name.split(".").pop() || "webp";
      const fileName = `${user?.id}/global/server-emojis/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const url = await uploadChatMedia("chat-images", fileName, compressed);
      await createServerEmoji(serverId, cleanName, url);
      toast({ title: `Emoji :${cleanName}: created — type :${cleanName}: in chat` });
      resetUpload();
      setUploadOpen(false);
      useExpressions.getState().invalidate();
      void useExpressions.getState().ensureLoaded(user?.id ?? null);
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't create emoji", description: error.message, variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteServerEmoji(deleteTarget.id);
      toast({ title: `:${deleteTarget.name}: deleted` });
      setDeleteTarget(null);
      useExpressions.getState().invalidate();
      void useExpressions.getState().ensureLoaded(user?.id ?? null);
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't delete emoji", description: error.message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const filteredEmojis = emojiQuery.trim()
    ? emojis.filter((e) => e.name.toLowerCase().includes(emojiQuery.trim().toLowerCase()))
    : emojis;

  const copyCode = async (emojiName: string) => {
    try {
      await navigator.clipboard.writeText(`:${emojiName}:`);
      toast({ title: `Copied :${emojiName}:` });
    } catch {
      toast({ title: "Couldn't copy", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Emoji</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Custom emoji for this server. Type <code className="text-xs bg-muted px-1 rounded">:name:</code> in chat to use them.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={() => { resetUpload(); setUploadOpen(true); }}>
            <SmilePlus className="h-4 w-4 mr-1" /> Upload Emoji
          </Button>
        )}
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={emojiQuery}
          onChange={(e) => setEmojiQuery(e.target.value)}
          placeholder="Search emoji"
          className="h-9 bg-muted/70 border-transparent pl-9"
          aria-label="Search emoji"
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filteredEmojis.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border py-12 text-center">
          <SmilePlus className="h-8 w-8 text-muted-foreground/50 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">
            {emojiQuery.trim() ? `No emoji match “${emojiQuery.trim()}”.` : "No custom emoji yet."}
          </p>
          {canManage && !emojiQuery.trim() && <p className="text-xs text-muted-foreground/70 mt-1">Upload your first emoji to get started.</p>}
        </div>
      ) : (
        <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
          {filteredEmojis.map((emoji) => (
            <div
              key={emoji.id}
              className="group relative rounded-xl border border-white/10 bg-white/[0.02] p-2 flex flex-col items-center gap-1 hover:border-brand/40 hover:bg-white/[0.04] transition-colors"
            >
              <SignedChatImage src={emoji.url} alt={`:${emoji.name}:`} className="h-10 w-10 object-contain" placeholderClassName="h-10 w-10" />
              <p className="text-[10px] text-muted-foreground truncate w-full text-center">:{emoji.name}:</p>
              <div className="absolute inset-0 rounded-lg bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1">
                <button
                  type="button"
                  onClick={() => copyCode(emoji.name)}
                  className="h-7 w-7 rounded-md bg-white/10 hover:bg-white/20 flex items-center justify-center"
                  aria-label={`Copy :${emoji.name}:`}
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(emoji)}
                    className="h-7 w-7 rounded-md bg-white/10 hover:bg-destructive/60 flex items-center justify-center"
                    aria-label={`Delete :${emoji.name}:`}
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
              <SmilePlus className="h-5 w-5" /> Upload Emoji
            </DialogTitle>
            <DialogDescription>
              PNG, JPG or GIF. Keep it small — 128px or less works best.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="emoji-name">Name</Label>
              <Input
                id="emoji-name"
                value={name}
                onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))}
                placeholder="e.g. pepe_party"
                maxLength={32}
                className="font-mono"
              />
              {name && (
                <p className="text-[11px] text-muted-foreground">
                  Usage: <code className="bg-muted px-1 rounded">:{name}:</code>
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
                  <img src={preview} alt="Emoji preview" className="h-16 w-16 object-contain" />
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
              Messages that already used this emoji will show the raw :{deleteTarget?.name}: text instead.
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
              Delete Emoji
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
