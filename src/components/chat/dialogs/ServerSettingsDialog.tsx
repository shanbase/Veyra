import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { toast } from "@/hooks/use-toast";
import { Loader2, Settings, ImagePlus, Trash2, AlertTriangle, Hash, FolderPlus, Plus, X } from "lucide-react";
import {
  updateServer, deleteServer, listServerChannels, createChannel, createCategory,
  type ServerDetail, type ServerChannel, type ServerCategory,
} from "@/lib/chat/servers";
import { hasPerm, permBits, PERMISSIONS } from "@/lib/chat/permissions";
import { useAuth } from "@/hooks/useAuth";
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
  const { user } = useAuth();
  const [name, setName] = useState(detail.server.name);
  const [iconUrl, setIconUrl] = useState<string | null>(detail.server.icon_url);
  const [iconPreview, setIconPreview] = useState<string | null>(detail.server.icon_url);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [channels, setChannels] = useState<ServerChannel[]>([]);
  const [categories, setCategories] = useState<ServerCategory[]>([]);
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelCategory, setNewChannelCategory] = useState<string>("none");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);

  const canManageChannels = detail.is_owner || hasPerm(permBits(detail.my_permissions), PERMISSIONS.MANAGE_CHANNELS);

  const refreshChannels = async () => {
    try {
      const ch = await listServerChannels(detail.server.id);
      setCategories(ch.categories);
      setChannels(ch.channels.filter((c) => c.kind === "channel"));
    } catch {
      // non-fatal — settings still work without the channel list
    }
  };

  useEffect(() => {
    setName(detail.server.name);
    setIconUrl(detail.server.icon_url);
    setIconPreview(detail.server.icon_url);
    if (open) void refreshChannels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail, open]);

  const handleCreateChannel = async () => {
    const name = newChannelName.trim().toLowerCase().replace(/\s+/g, "-");
    if (!name || creatingChannel) return;
    setCreatingChannel(true);
    try {
      await createChannel(detail.server.id, name, {
        category_id: newChannelCategory === "none" ? null : newChannelCategory,
      });
      setNewChannelName("");
      await refreshChannels();
      onUpdated();
    } catch (error: any) {
      toast({ title: "Couldn't create channel", description: error.message, variant: "destructive" });
    } finally {
      setCreatingChannel(false);
    }
  };

  const handleCreateCategory = async () => {
    const name = newCategoryName.trim();
    if (!name || creatingCategory) return;
    setCreatingCategory(true);
    try {
      await createCategory(detail.server.id, name);
      setNewCategoryName("");
      await refreshChannels();
      onUpdated();
    } catch (error: any) {
      toast({ title: "Couldn't create category", description: error.message, variant: "destructive" });
    } finally {
      setCreatingCategory(false);
    }
  };

  const handleIconPick = async (file: File | undefined) => {
    if (!file) return;
    setIconPreview(URL.createObjectURL(file));
    try {
      const compressed = await compressImageForUpload(file);
      const ext = compressed.name.split(".").pop() || "webp";
      // chat-upload requires paths shaped <user_id>/<scope>/<file> where the
      // scope is 'global', 'announcements', or a conversation — 'global' keeps
      // server icons world-readable like Discord CDN links.
      const fileName = `${user?.id}/global/server-icons/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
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
        <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings className="h-5 w-5" />
              Server Settings
            </DialogTitle>
            <DialogDescription>
              {detail.is_owner ? "You own this server." : "Server overview."}
            </DialogDescription>
          </DialogHeader>

          <ScrollArea className="flex-1 -mx-6 px-6">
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

            {canManageChannels && (
              <div className="rounded-lg border border-border p-3 space-y-2">
                <p className="text-sm font-medium">Channels</p>
                <div className="max-h-40 overflow-y-auto space-y-0.5 -mx-1 px-1">
                  {categories.map((cat) => (
                    <div key={cat.id}>
                      <p className="px-1.5 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {cat.name}
                      </p>
                      {channels.filter((c) => c.category_id === cat.id).map((c) => (
                        <p key={c.id} className="flex items-center gap-1.5 px-1.5 py-0.5 text-sm text-muted-foreground">
                          <Hash className="h-3.5 w-3.5 flex-shrink-0" />
                          <span className="truncate">{c.name}</span>
                        </p>
                      ))}
                    </div>
                  ))}
                  {channels.filter((c) => !c.category_id).map((c) => (
                    <p key={c.id} className="flex items-center gap-1.5 px-1.5 py-0.5 text-sm text-muted-foreground">
                      <Hash className="h-3.5 w-3.5 flex-shrink-0" />
                      <span className="truncate">{c.name}</span>
                    </p>
                  ))}
                  {channels.length === 0 && <p className="text-xs text-muted-foreground px-1.5 py-1">No channels yet.</p>}
                </div>
                {creatingChannel ? (
                  <div className="flex items-center gap-1.5">
                    <Hash className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                    <Input
                      autoFocus value={newChannelName} placeholder="channel-name"
                      onChange={(e) => setNewChannelName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void handleCreateChannel(); if (e.key === "Escape") setCreatingChannel(false); }}
                      className="h-8 text-sm"
                    />
                    <Select value={newChannelCategory} onValueChange={setNewChannelCategory}>
                      <SelectTrigger className="h-8 w-32 text-xs"><SelectValue placeholder="Category" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No category</SelectItem>
                        {categories.map((cat) => <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => setCreatingChannel(false)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" className="w-full" onClick={() => setCreatingChannel(true)}>
                    <Plus className="h-4 w-4 mr-1" /> Create Channel
                  </Button>
                )}
                {creatingCategory ? (
                  <div className="flex items-center gap-1.5">
                    <Input
                      autoFocus value={newCategoryName} placeholder="Category name"
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void handleCreateCategory(); if (e.key === "Escape") setCreatingCategory(false); }}
                      className="h-8 text-sm"
                    />
                    <Button size="sm" variant="ghost" className="h-8 w-8 p-0" onClick={() => setCreatingCategory(false)}>
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <Button variant="outline" size="sm" className="w-full" onClick={() => setCreatingCategory(true)}>
                    <FolderPlus className="h-4 w-4 mr-1" /> Create Category
                  </Button>
                )}
              </div>
            )}

            <div className="rounded-lg border border-border p-3 space-y-2">
              <p className="text-sm font-medium">Members ({detail.members.length})</p>
              <div className="flex flex-wrap gap-1.5">
                {detail.members.slice(0, 12).map((m) => (
                  <span key={m.user_id} className="inline-flex items-center gap-1.5 rounded-full bg-sidebar-accent px-2 py-0.5 text-xs max-w-full">
                    <Avatar className="h-4 w-4 flex-shrink-0">
                      <AvatarImage src={m.avatar_url || undefined} />
                      <AvatarFallback className="text-[8px]">{(m.display_name || m.username)[0]?.toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <span className="truncate max-w-[140px]">{m.nickname || m.display_name || m.username}</span>
                    {detail.server.owner_id === m.user_id && <span className="text-amber-500 flex-shrink-0">★</span>}
                  </span>
                ))}
                {detail.members.length > 12 && (
                  <span className="text-xs text-muted-foreground px-1">+{detail.members.length - 12} more</span>
                )}
              </div>
            </div>
          </div>
          </ScrollArea>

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
