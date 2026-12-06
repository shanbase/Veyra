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
import { toast } from "@/hooks/use-toast";
import { Loader2, Link2, Copy, Trash2, UserPlus } from "lucide-react";
import {
  createServerInvite, listServerInvites, revokeServerInvite,
  type ServerChannel, type ServerInvite,
} from "@/lib/chat/servers";

interface InviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serverId: string;
  channels: ServerChannel[];
}

export function InviteDialog({ open, onOpenChange, serverId, channels }: InviteDialogProps) {
  const [invites, setInvites] = useState<ServerInvite[]>([]);
  const [channelId, setChannelId] = useState<string>("default");
  const [maxUses, setMaxUses] = useState<string>("");
  const [expiresHours, setExpiresHours] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      setInvites(await listServerInvites(serverId));
    } catch {
      // non-fatal — dialog still works for creating
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, serverId]);

  const inviteUrl = (code: string) => {
    const base = window.location.origin;
    return `${base}/invite/${code}`;
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      const result = await createServerInvite(serverId, channelId === "default" ? null : channelId, {
        max_uses: maxUses ? Number(maxUses) : undefined,
        expires_in_hours: expiresHours ? Number(expiresHours) : undefined,
      });
      await refresh();
      // Auto-copy the fresh invite
      try {
        await navigator.clipboard.writeText(inviteUrl(result.code));
        toast({ title: "Invite created and copied" });
      } catch {
        toast({ title: "Invite created" });
      }
    } catch (error: any) {
      toast({ title: "Couldn't create invite", description: error.message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(inviteUrl(code));
      toast({ title: "Invite link copied" });
    } catch {
      toast({ title: "Couldn't copy", variant: "destructive" });
    }
  };

  const handleRevoke = async (inviteId: string) => {
    try {
      await revokeServerInvite(inviteId);
      await refresh();
    } catch (error: any) {
      toast({ title: "Couldn't revoke invite", description: error.message, variant: "destructive" });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5" />
            Invite People
          </DialogTitle>
          <DialogDescription>
            Create a link anyone can use to join this server.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Channel</Label>
              <Select value={channelId} onValueChange={setChannelId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Default (server home)</SelectItem>
                  {channels.map((c) => (
                    <SelectItem key={c.id} value={c.id}>#{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="invite-max-uses">Max uses</Label>
              <Input
                id="invite-max-uses"
                type="number"
                min={1}
                max={1000}
                placeholder="Unlimited"
                value={maxUses}
                onChange={(e) => setMaxUses(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="invite-expiry">Expires in (hours)</Label>
            <Input
              id="invite-expiry"
              type="number"
              min={1}
              max={8760}
              placeholder="Never"
              value={expiresHours}
              onChange={(e) => setExpiresHours(e.target.value)}
            />
          </div>
          <Button onClick={handleCreate} disabled={creating} className="w-full">
            {creating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Link2 className="h-4 w-4 mr-2" />}
            Generate Invite Link
          </Button>

          {loading ? (
            <div className="flex justify-center py-4">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : invites.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Active invites</p>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {invites.map((invite) => {
                  const expired = invite.expires_at && new Date(invite.expires_at) < new Date();
                  const maxed = invite.max_uses != null && invite.uses >= invite.max_uses;
                  const dead = expired || maxed;
                  return (
                    <div key={invite.id} className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-mono truncate">{invite.code}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {invite.uses}{invite.max_uses != null ? `/${invite.max_uses}` : ""} uses
                          {invite.channel_name ? ` · #${invite.channel_name}` : ""}
                          {dead ? " · expired" : ""}
                        </p>
                      </div>
                      {!dead && (
                        <>
                          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => handleCopy(invite.code)} aria-label="Copy invite link">
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" onClick={() => handleRevoke(invite.id)} aria-label="Revoke invite">
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
