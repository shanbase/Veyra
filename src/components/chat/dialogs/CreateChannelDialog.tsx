import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Hash, Loader2, Lock, Megaphone, Volume2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { createChannel, VOICE_USER_LIMIT_OPTIONS, type ServerCategory, type ServerRole } from "@/lib/chat/servers";
import { PERMISSIONS } from "@/lib/chat/permissions";

interface CreateChannelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serverId: string;
  categories: ServerCategory[];
  roles: ServerRole[];
  presetCategoryId?: string | null;
  onCreated: (channelId: string) => void;
}

const NO_CATEGORY = "__none";

const SLOWMODE_OPTIONS: Array<[number, string]> = [
  [0, "Off"],
  [5, "5 seconds"],
  [15, "15 seconds"],
  [30, "30 seconds"],
  [60, "1 minute"],
  [300, "5 minutes"],
  [600, "10 minutes"],
  [3600, "1 hour"],
  [7200, "2 hours"],
  [21600, "6 hours"],
];

export function CreateChannelDialog({
  open,
  onOpenChange,
  serverId,
  categories,
  roles,
  presetCategoryId,
  onCreated,
}: CreateChannelDialogProps) {
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState(NO_CATEGORY);
  const [topic, setTopic] = useState("");
  const [channelType, setChannelType] = useState<"text" | "announcement" | "voice">("text");
  const [slowmode, setSlowmode] = useState("0");
  const [userLimit, setUserLimit] = useState("0");
  const [isPrivate, setIsPrivate] = useState(false);
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) {
      setName("");
      setCategoryId(presetCategoryId || NO_CATEGORY);
      setTopic("");
      setChannelType("text");
      setSlowmode("0");
      setUserLimit("0");
      setIsPrivate(false);
      setSelectedRoleIds([]);
    }
  }, [open, presetCategoryId]);

  const customRoles = roles.filter((r) => !r.is_everyone);
  const everyoneRole = roles.find((r) => r.is_everyone);

  const toggleRole = (roleId: string, checked: boolean) => {
    setSelectedRoleIds((prev) =>
      checked ? [...prev, roleId] : prev.filter((id) => id !== roleId),
    );
  };

  const handleCreate = async () => {
    const cleanName = name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9\-_]/g, "");
    if (!cleanName || creating) return;
    setCreating(true);
    try {
      const view = PERMISSIONS.VIEW_CHANNEL.toString();
      const overwrites: { role_id: string; allow: string; deny: string }[] = [];
      if (isPrivate) {
        if (everyoneRole) overwrites.push({ role_id: everyoneRole.id, allow: "0", deny: view });
        for (const roleId of selectedRoleIds) {
          overwrites.push({ role_id: roleId, allow: view, deny: "0" });
        }
      }
      const channelId = await createChannel(serverId, cleanName, {
        category_id: categoryId === NO_CATEGORY ? null : categoryId,
        topic: channelType === "voice" ? null : topic.trim() || null,
        private: isPrivate,
        kind: channelType === "voice" ? "voice" : "channel",
        user_limit: channelType === "voice" ? Number(userLimit || 0) : 0,
        is_announcement: channelType === "announcement",
        rate_limit_per_user: channelType === "voice" ? 0 : Number(slowmode || 0),
        overwrites,
      });
      onOpenChange(false);
      onCreated(channelId);
    } catch (error: any) {
      toast({ title: "Couldn't create channel", description: error.message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create Channel</DialogTitle>
          <DialogDescription>Text channels are where your members chat. Voice channels are for hanging out with calls.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="new-channel-name">Channel Name</Label>
            <div className="relative">
              {channelType === "voice" ? (
                <Volume2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              ) : (
                <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              )}
              <Input
                id="new-channel-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="new-channel"
                className="pl-9"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreate();
                }}
              />
            </div>
            {name.trim() && name.trim().toLowerCase() !== name.trim() ? (
              <p className="text-xs text-muted-foreground">
                Will appear as: {name.trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9\-_]/g, "")}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-channel-category">Category</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger id="new-channel-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_CATEGORY}>No category</SelectItem>
                {categories.map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {channelType !== "voice" && (
          <div className="space-y-1.5">
            <Label htmlFor="new-channel-topic">Topic <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input
              id="new-channel-topic"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="What's this channel about?"
              maxLength={1024}
            />
          </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-channel-type">Channel Type</Label>
              <Select value={channelType} onValueChange={(v) => setChannelType(v as "text" | "announcement" | "voice")}>
                <SelectTrigger id="new-channel-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">Text channel</SelectItem>
                  <SelectItem value="announcement">Announcement channel</SelectItem>
                  <SelectItem value="voice">Voice channel</SelectItem>
                </SelectContent>
              </Select>
              {channelType === "announcement" && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Megaphone className="h-3.5 w-3.5 flex-shrink-0" />
                  Only members with Send Messages can post.
                </p>
              )}
              {channelType === "voice" && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Volume2 className="h-3.5 w-3.5 flex-shrink-0" />
                  Members join to talk — no messages, just calls.
                </p>
              )}
            </div>
            {channelType === "voice" ? (
            <div className="space-y-1.5">
              <Label htmlFor="new-channel-user-limit">User Limit</Label>
              <Select value={userLimit} onValueChange={setUserLimit}>
                <SelectTrigger id="new-channel-user-limit">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VOICE_USER_LIMIT_OPTIONS.map(([value, label]) => (
                    <SelectItem key={value} value={String(value)}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Members beyond this limit can't join until someone leaves.</p>
            </div>
            ) : (
            <div className="space-y-1.5">
              <Label htmlFor="new-channel-slowmode">Slowmode</Label>
              <Select value={slowmode} onValueChange={setSlowmode}>
                <SelectTrigger id="new-channel-slowmode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SLOWMODE_OPTIONS.map(([seconds, label]) => (
                    <SelectItem key={seconds} value={String(seconds)}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
              <div className="space-y-0.5">
                <Label htmlFor="new-channel-private" className="text-sm font-medium">Private channel</Label>
                <p className="text-xs text-muted-foreground">
                  Only selected roles and members with explicit access can view this channel.
                </p>
              </div>
            </div>
            <Switch id="new-channel-private" checked={isPrivate} onCheckedChange={setIsPrivate} />
          </div>
          {isPrivate && (
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Roles that can view
              </Label>
              {customRoles.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No custom roles yet. Only you and admins can view it for now; adjust later in channel permissions.
                </p>
              ) : (
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
                  {customRoles.map((role) => (
                    <label key={role.id} className="flex cursor-pointer items-center gap-2.5 rounded px-1.5 py-1 hover:bg-sidebar-accent/50">
                      <Checkbox
                        checked={selectedRoleIds.includes(role.id)}
                        onCheckedChange={(checked) => toggleRole(role.id, checked === true)}
                      />
                      <span
                        className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
                        style={{ backgroundColor: role.color || "var(--muted-foreground)" }}
                      />
                      <span className="truncate text-sm">@{role.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void handleCreate()} disabled={creating || !name.trim()}>
            {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create Channel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
