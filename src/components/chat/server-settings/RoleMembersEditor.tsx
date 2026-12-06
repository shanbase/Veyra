import { useMemo, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, UserPlus, X } from "lucide-react";
import {
  setServerMemberRoles,
  type ServerDetail, type ServerMember, type ServerRole,
} from "@/lib/chat/servers";

interface RoleMembersEditorProps {
  detail: ServerDetail;
  role: ServerRole;
  canManage: boolean;
  onChanged: () => void;
}

const displayName = (m: ServerMember) => m.nickname || m.display_name || m.username;

// Discord-style member list inside the role editor: shows who has the role and
// lets managers add/remove members without leaving the Roles section.
export function RoleMembersEditor({ detail, role, canManage, onChanged }: RoleMembersEditorProps) {
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [busyUser, setBusyUser] = useState<string | null>(null);

  const hasRole = (m: ServerMember) => (m.role_ids || []).includes(role.id);

  const withRole = useMemo(
    () => detail.members.filter(hasRole).sort((a, b) => displayName(a).localeCompare(displayName(b))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [detail.members, role.id],
  );
  const withoutRole = useMemo(() => {
    const q = query.trim().toLowerCase();
    return detail.members
      .filter((m) => !hasRole(m))
      .filter((m) => !q || displayName(m).toLowerCase().includes(q) || (m.username || "").toLowerCase().includes(q))
      .sort((a, b) => displayName(a).localeCompare(displayName(b)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.members, role.id, query]);

  const applyRole = async (m: ServerMember, add: boolean) => {
    const current = new Set(m.role_ids || []);
    if (add) current.add(role.id); else current.delete(role.id);
    setBusyUser(m.user_id);
    try {
      await setServerMemberRoles(detail.server.id, m.user_id, [...current]);
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't update roles", description: error.message, variant: "destructive" });
    } finally {
      setBusyUser(null);
    }
  };

  const memberRow = (m: ServerMember, action: "add" | "remove") => (
    <div key={m.user_id} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
      <Avatar className="h-7 w-7 flex-shrink-0">
        <AvatarImage src={m.avatar_url || undefined} />
        <AvatarFallback className="text-[10px]">{displayName(m)[0]?.toUpperCase()}</AvatarFallback>
      </Avatar>
      <div className="flex-1 min-w-0">
        <p className="text-sm truncate">{displayName(m)}</p>
        <p className="text-[11px] text-muted-foreground truncate">@{m.username}</p>
      </div>
      {canManage && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 flex-shrink-0"
          disabled={busyUser === m.user_id}
          onClick={() => void applyRole(m, action === "add")}
          aria-label={action === "add" ? `Add ${displayName(m)}` : `Remove ${displayName(m)}`}
        >
          {busyUser === m.user_id ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : action === "add" ? (
            <UserPlus className="h-3.5 w-3.5" />
          ) : (
            <X className="h-3.5 w-3.5" />
          )}
        </Button>
      )}
    </div>
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold">Members</h4>
        {canManage && (
          <Button variant="outline" size="sm" onClick={() => { setQuery(""); setAddOpen(true); }}>
            <UserPlus className="h-3.5 w-3.5 mr-1" /> Add Members
          </Button>
        )}
      </div>
      <div className="rounded-lg border border-border max-h-56 overflow-y-auto p-1.5 space-y-0.5">
        {withRole.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-4">No members have this role yet.</p>
        ) : (
          withRole.map((m) => memberRow(m, "remove"))
        )}
      </div>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Add members to {role.name}</DialogTitle>
            <DialogDescription>Click a member to give them this role.</DialogDescription>
          </DialogHeader>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search members"
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-1 focus:ring-ring"
            autoFocus
          />
          <div className="max-h-72 overflow-y-auto -mx-1 px-1 space-y-0.5">
            {withoutRole.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">Everyone already has this role.</p>
            ) : (
              withoutRole.map((m) => memberRow(m, "add"))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
