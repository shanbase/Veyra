import { useCallback, useEffect, useMemo, useState } from "react";
import { Crown, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { supabase } from "@/integrations/supabase/client";
import { useGlobalPresence } from "@/hooks/usePresence";
import { getServer, type ServerDetail, type ServerRole } from "@/lib/chat/servers";
import { UserProfileDialog } from "@/components/profile/UserProfileDialog";
import { ServerTagPill } from "@/components/chat/ServerTagPill";
import { cn } from "@/lib/utils";

interface ServerMembersPanelProps {
  serverId: string;
}

interface MemberGroup {
  key: string;
  label: string | null;
  color: string | null;
  members: ServerDetail["members"];
}

export function ServerMembersPanel({ serverId }: ServerMembersPanelProps) {
  const [detail, setDetail] = useState<ServerDetail | null>(null);
  const [query, setQuery] = useState("");
  const [profileUserId, setProfileUserId] = useState<string | null>(null);
  const { onlineUsers } = useGlobalPresence();

  const refresh = useCallback(async () => {
    try {
      setDetail(await getServer(serverId));
    } catch { void 0; }
  }, [serverId]);

  useEffect(() => {
    setDetail(null);
    void refresh();
    const ch = supabase
      .channel(`server-members:${serverId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "server_members", filter: `server_id=eq.${serverId}` }, () => refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "server_member_roles", filter: `server_id=eq.${serverId}` }, () => refresh())
      .on("postgres_changes", { event: "*", schema: "public", table: "server_roles", filter: `server_id=eq.${serverId}` }, () => refresh())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [serverId, refresh]);

  const groups = useMemo<MemberGroup[]>(() => {
    if (!detail) return [];
    const rolesById = new Map(detail.roles.map((r: ServerRole) => [r.id, r]));
    const hoisted = detail.roles
      .filter((r) => r.hoist && !r.is_everyone)
      .sort((a, b) => b.position - a.position);

    const memberRoleIds = (m: ServerDetail["members"][number]) => m.role_ids || [];
    const assigned = new Set<string>();
    const result: MemberGroup[] = [];

    for (const role of hoisted) {
      const members = detail.members.filter((m) =>
        memberRoleIds(m).includes(role.id) && !assigned.has(m.user_id),
      );
      for (const m of members) assigned.add(m.user_id);
      if (members.length > 0) result.push({ key: role.id, label: role.name, color: role.color, members });
    }

    const rest = detail.members.filter((m) => !assigned.has(m.user_id));
    if (rest.length > 0) result.push({ key: "__other__", label: null, color: null, members: rest });
    return result;
  }, [detail]);

  const filtered = useMemo(() => {
    if (!detail) return [];
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((g) => ({
        ...g,
        members: g.members.filter((m) =>
          (m.nickname || m.display_name || m.username || "").toLowerCase().includes(q)
          || (m.username || "").toLowerCase().includes(q),
        ),
      }))
      .filter((g) => g.members.length > 0 || (q && g.label?.toLowerCase().includes(q)));
  }, [groups, query, detail]);

  if (!detail) {
    return (
      <div className="w-60 flex-shrink-0 border-l border-sidebar-border hidden lg:flex flex-col items-center justify-center">
        <div className="h-5 w-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const renderMember = (m: ServerDetail["members"][number]) => {
    const name = m.nickname || m.display_name || m.username;
    const isOwner = detail.server.owner_id === m.user_id;
    const online = onlineUsers.has(m.user_id);
    const memberRoles = (m.role_ids || [])
      .map((id) => detail.roles.find((r) => r.id === id))
      .filter((r): r is ServerRole => !!r && !r.is_everyone)
      .sort((a, b) => b.position - a.position)
      .slice(0, 2);
    return (
      <button
        key={m.user_id}
        type="button"
        onClick={() => setProfileUserId(m.user_id)}
        className={cn(
          "flex items-center gap-2 w-full px-2 py-1.5 rounded-md text-left transition-colors hover:bg-sidebar-accent/60",
          !online && "opacity-60",
        )}
      >
        <div className="relative flex-shrink-0">
          <Avatar className="h-6 w-6">
            <AvatarImage src={m.avatar_url || undefined} />
            <AvatarFallback className="text-[9px]">{(m.display_name || m.username)[0]?.toUpperCase()}</AvatarFallback>
          </Avatar>
          <span
            className={cn(
              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-background",
              online ? "bg-green-500" : "bg-muted-foreground/50",
            )}
          />
        </div>
        <div className="flex-1 min-w-0">
          <p className="flex items-center gap-1.5 text-sm leading-tight">
            <span
              className="truncate"
              style={memberRoles[0]?.color ? { color: memberRoles[0].color } : undefined}
            >
              {name}
            </span>
            {m.tag_server_id === detail.server.id && detail.server.tag_name && (
              <ServerTagPill badge={detail.server.tag_badge} name={detail.server.tag_name} color={detail.server.tag_color} />
            )}
            {isOwner && (
              <span title="Server Owner" role="img" aria-label="Server Owner" className="inline-flex flex-shrink-0 text-amber-500">
                <Crown className="h-3.5 w-3.5" />
              </span>
            )}
            {memberRoles[0] && (
              <span
                className="inline-flex max-w-[92px] flex-shrink-0 items-center gap-1 rounded bg-muted/60 px-1.5 py-px text-[10px] font-semibold leading-tight text-muted-foreground"
                style={memberRoles[0].color ? { color: memberRoles[0].color, backgroundColor: `color-mix(in srgb, ${memberRoles[0].color} 16%, transparent)` } : undefined}
              >
                {memberRoles[0].color && (
                  <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: memberRoles[0].color }} />
                )}
                <span className="truncate">{memberRoles[0].name}</span>
              </span>
            )}
          </p>
        </div>
      </button>
    );
  };

  return (
    <div className="w-60 flex-shrink-0 border-l border-sidebar-border hidden lg:flex flex-col h-full bg-sidebar/30">
      <div className="px-3 pt-3 pb-2 flex-shrink-0">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search members"
            className="h-8 pl-8 text-sm bg-sidebar-accent/50 border-0"
          />
        </div>
      </div>
      <ScrollArea className="flex-1">
        <div className="px-2 pb-3 space-y-3">
          {filtered.map((group) => (
            <div key={group.key}>
              {group.label && (
                <p
                  className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide truncate"
                  style={group.color ? { color: group.color } : undefined}
                >
                  {group.label} — {group.members.length}
                </p>
              )}
              <div className="space-y-0.5">{group.members.map(renderMember)}</div>
            </div>
          ))}
          {filtered.length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-4">No members found.</p>
          )}
        </div>
      </ScrollArea>
      <UserProfileDialog userId={profileUserId} onOpenChange={(open) => !open && setProfileUserId(null)} />
    </div>
  );
}
