import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { Loader2, Link2, Copy, Trash2 } from "lucide-react";
import {
  createServerInvite, listServerInvites, revokeServerInvite,
  type ServerChannel, type ServerInvite,
} from "@/lib/chat/servers";

interface InvitesSectionProps {
  serverId: string;
  channels: ServerChannel[];
  canManage: boolean;
}

export function InvitesSection({ serverId, channels, canManage }: InvitesSectionProps) {
  const [invites, setInvites] = useState<ServerInvite[]>([]);
  const [channelId, setChannelId] = useState<string>("default");
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setInvites(await listServerInvites(serverId));
    } catch { void 0; } finally {
      setLoading(false);
    }
  }, [serverId]);

  useEffect(() => { void refresh(); }, [refresh]);

  const inviteUrl = (code: string) => `${window.location.origin}/invite/${code}`;

  const handleCreate = async () => {
    setCreating(true);
    try {
      const result = await createServerInvite(serverId, channelId === "default" ? null : channelId, {
        expires_in_hours: 720,
      });
      await refresh();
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
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Invites</h2>
        <p className="text-sm text-muted-foreground mt-0.5">
          Invite people to this server with a shareable link.
        </p>
      </div>

      {canManage && (
        <div className="rounded-lg border border-border p-4 space-y-3">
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
          <p className="text-xs text-muted-foreground">
            Links expire after 30 days and can be used unlimited times.
          </p>
          <Button onClick={handleCreate} disabled={creating}>
            {creating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Link2 className="h-4 w-4 mr-2" />}
            Generate Invite Link
          </Button>
        </div>
      )}

      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
          Active Invites {invites.length > 0 && `(${invites.length})`}
        </p>
        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : invites.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center border border-dashed border-border rounded-lg">
            No active invites yet.
          </p>
        ) : (
          <div className="space-y-1.5">
            {invites.map((invite) => {
              const expired = invite.expires_at && new Date(invite.expires_at) < new Date();
              const maxed = invite.max_uses != null && invite.uses >= invite.max_uses;
              const dead = expired || maxed;
              return (
                <div key={invite.id} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2.5">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-mono truncate">{invite.code}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {invite.uses}{invite.max_uses != null ? `/${invite.max_uses}` : ""} uses
                      {invite.channel_name ? ` · #${invite.channel_name}` : ""}
                      {invite.expires_at && !expired
                        ? ` · expires ${new Date(invite.expires_at).toLocaleDateString()}`
                        : ""}
                      {dead ? " · expired" : ""}
                    </p>
                  </div>
                  {!dead && canManage && (
                    <>
                      <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => handleCopy(invite.code)} aria-label="Copy invite link">
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => handleRevoke(invite.id)} aria-label="Revoke invite">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
