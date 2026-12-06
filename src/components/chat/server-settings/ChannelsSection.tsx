import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { Hash, FolderPlus, Plus, X, Loader2 } from "lucide-react";
import {
  createChannel, createCategory,
  type ServerChannel, type ServerCategory,
} from "@/lib/chat/servers";

interface ChannelsSectionProps {
  serverId: string;
  channels: ServerChannel[];
  categories: ServerCategory[];
  canManage: boolean;
  onChanged: () => void;
}

export function ChannelsSection({ serverId, channels, categories, canManage, onChanged }: ChannelsSectionProps) {
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [channelName, setChannelName] = useState("");
  const [channelCategory, setChannelCategory] = useState<string>("none");
  const [categoryName, setCategoryName] = useState("");
  const [busy, setBusy] = useState(false);

  const sortedCategories = [...categories].sort((a, b) => a.position - b.position);
  const uncategorized = channels
    .filter((c) => !c.category_id)
    .sort((a, b) => a.position - b.position);

  const handleCreateChannel = async () => {
    const name = channelName.trim().toLowerCase().replace(/\s+/g, "-");
    if (!name || busy) return;
    setBusy(true);
    try {
      await createChannel(serverId, name, {
        category_id: channelCategory === "none" ? null : channelCategory,
      });
      setChannelName("");
      setCreatingChannel(false);
      toast({ title: `Channel #${name} created` });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't create channel", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCategory = async () => {
    const name = categoryName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await createCategory(serverId, name);
      setCategoryName("");
      setCreatingCategory(false);
      toast({ title: `Category "${name}" created` });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't create category", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const channelRow = (c: ServerChannel) => (
    <div key={c.id} className="flex items-center gap-2 px-3 py-1.5 text-sm text-muted-foreground">
      <Hash className="h-4 w-4 flex-shrink-0 opacity-70" />
      <span className="truncate">{c.name}</span>
      {c.topic && <span className="truncate text-xs opacity-70 hidden sm:inline">— {c.topic}</span>}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Channels</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Organize conversations into categories and channels.
          </p>
        </div>
        {canManage && (
          <div className="flex gap-2 flex-shrink-0">
            <Button variant="outline" size="sm" onClick={() => { setCreatingCategory(true); setCreatingChannel(false); }}>
              <FolderPlus className="h-4 w-4 mr-1" /> Category
            </Button>
            <Button size="sm" onClick={() => { setCreatingChannel(true); setCreatingCategory(false); }}>
              <Plus className="h-4 w-4 mr-1" /> Channel
            </Button>
          </div>
        )}
      </div>

      {/* Structure overview */}
      <div className="rounded-lg border border-border bg-sidebar/30 divide-y divide-border overflow-hidden">
        {sortedCategories.map((cat) => {
          const catChannels = channels
            .filter((c) => c.category_id === cat.id)
            .sort((a, b) => a.position - b.position);
          return (
            <div key={cat.id}>
              <p className="px-3 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {cat.name}
              </p>
              {catChannels.length === 0 ? (
                <p className="px-3 pb-2 text-xs text-muted-foreground/70 italic">No channels</p>
              ) : (
                catChannels.map(channelRow)
              )}
            </div>
          );
        })}
        {uncategorized.length > 0 && (
          <div>
            {sortedCategories.length > 0 && (
              <p className="px-3 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Uncategorized
              </p>
            )}
            {uncategorized.map(channelRow)}
          </div>
        )}
        {channels.length === 0 && (
          <p className="px-3 py-6 text-sm text-muted-foreground text-center">No channels yet.</p>
        )}
      </div>

      {/* Inline create forms */}
      {canManage && creatingChannel && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
          <p className="text-sm font-medium">Create Channel</p>
          <div className="flex items-center gap-1.5">
            <Hash className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            <Input
              autoFocus
              value={channelName}
              placeholder="channel-name"
              onChange={(e) => setChannelName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreateChannel();
                if (e.key === "Escape") setCreatingChannel(false);
              }}
              className="h-9 text-sm"
            />
            <Select value={channelCategory} onValueChange={setChannelCategory}>
              <SelectTrigger className="h-9 w-36 text-xs"><SelectValue placeholder="Category" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No category</SelectItem>
                {sortedCategories.map((cat) => <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setCreatingChannel(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCreatingChannel(false)}>Cancel</Button>
            <Button size="sm" onClick={handleCreateChannel} disabled={busy || !channelName.trim()}>
              {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Create
            </Button>
          </div>
        </div>
      )}

      {canManage && creatingCategory && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
          <p className="text-sm font-medium">Create Category</p>
          <div className="flex items-center gap-1.5">
            <Input
              autoFocus
              value={categoryName}
              placeholder="Category name"
              onChange={(e) => setCategoryName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreateCategory();
                if (e.key === "Escape") setCreatingCategory(false);
              }}
              className="h-9 text-sm"
            />
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setCreatingCategory(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCreatingCategory(false)}>Cancel</Button>
            <Button size="sm" onClick={handleCreateCategory} disabled={busy || !categoryName.trim()}>
              {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Create
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
