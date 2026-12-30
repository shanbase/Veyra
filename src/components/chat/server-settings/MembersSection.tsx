import { useEffect, useMemo, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/use-toast";
import { Search, MoreHorizontal, Pencil, UserMinus, Crown, ShieldCheck, Ban, Clock, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  kickServerMember, setServerMemberNickname, setServerMemberRoles, transferServerOwnership,
  banServerMember, unbanServerMember, listBannedMembers, timeoutServerMember,
  type ServerDetail, type ServerMember, type BannedMember,
} from "@/lib/chat/servers";

interface MembersSectionProps {
  detail: ServerDetail;
  canKick: boolean;
  canBan?: boolean;
  canTimeout?: boolean;
  canManageGuild?: boolean;
  canManageNicknames: boolean;
  canManageRoles: boolean;
  isOwner: boolean;
  currentUserId?: string;
  onChanged: () => void;
}

const TIMEOUT_OPTIONS = [
  { label: "10 minutes", minutes: 10 },
  { label: "1 hour", minutes: 60 },
  { label: "1 day", minutes: 1440 },
  { label: "1 week", minutes: 10080 },
];

export function MembersSection({
  detail, canKick, canBan = false, canTimeout = false, canManageGuild = false, canManageNicknames, canManageRoles, isOwner, currentUserId, onChanged,
}: MembersSectionProps) {
  const canViewBanned = canBan || canManageGuild;
  const [query, setQuery] = useState("");
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [nickTarget, setNickTarget] = useState<ServerMember | null>(null);
  const [nickValue, setNickValue] = useState("");
  const [rolesTargetId, setRolesTargetId] = useState<string | null>(null);
  const [kickTarget, setKickTarget] = useState<ServerMember | null>(null);
  const [banTarget, setBanTarget] = useState<ServerMember | null>(null);
  const [banReason, setBanReason] = useState("");
  const [banned, setBanned] = useState<BannedMember[]>([]);
  const [bannedLoading, setBannedLoading] = useState(false);
  const [transferTarget, setTransferTarget] = useState<ServerMember | null>(null);

  const customRoles = useMemo(
    () => detail.roles.filter((r) => !r.is_everyone).sort((a, b) => b.position - a.position),
    [detail.roles],
  );
  const roleById = useMemo(() => new Map(detail.roles.map((r) => [r.id, r])), [detail.roles]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = [...detail.members].sort((a, b) => {
      const ao = detail.server.owner_id === a.user_id ? 0 : 1;
      const bo = detail.server.owner_id === b.user_id ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return (a.joined_at || "").localeCompare(b.joined_at || "");
    });
    if (!q) return list;
    return list.filter((m) =>
      (m.username || "").toLowerCase().includes(q) ||
      (m.display_name || "").toLowerCase().includes(q) ||
      (m.nickname || "").toLowerCase().includes(q),
    );
  }, [detail.members, detail.server.owner_id, query]);

  const displayName = (m: ServerMember) => m.nickname || m.display_name || m.username;

  const memberRoleIds = (m: ServerMember | null | undefined) => m?.role_ids || [];
  const rolesTarget = rolesTargetId ? detail.members.find((m) => m.user_id === rolesTargetId) || null : null;
  const visibleRoles = (m: ServerMember) =>
    memberRoleIds(m)
      .map((id) => roleById.get(id))
      .filter((r): r is NonNullable<typeof r> => !!r && !r.is_everyone)
      .sort((a, b) => b.position - a.position)
      .slice(0, 3);

  const canActOn = (m: ServerMember) =>
    m.user_id !== detail.server.owner_id && m.user_id !== currentUserId;

  const handleKick = async () => {
    if (!kickTarget) return;
    setBusyUser(kickTarget.user_id);
    try {
      await kickServerMember(detail.server.id, kickTarget.user_id);
      toast({ title: `${displayName(kickTarget)} was removed` });
      setKickTarget(null);
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't remove member", description: error.message, variant: "destructive" });
    } finally {
      setBusyUser(null);
    }
  };

  const loadBanned = async () => {
    if (!canViewBanned) return;
    setBannedLoading(true);
    try {
      setBanned(await listBannedMembers(detail.server.id));
    } catch { void 0; } finally {
      setBannedLoading(false);
    }
  };

  useEffect(() => {
    void loadBanned();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.server.id, canViewBanned]);

  const isTimedOut = (m: ServerMember) =>
    !!m.timeout_until && new Date(m.timeout_until).getTime() > Date.now();

  const handleBan = async () => {
    if (!banTarget) return;
    setBusyUser(banTarget.user_id);
    try {
      await banServerMember(detail.server.id, banTarget.user_id, banReason.trim() || null);
      toast({ title: `${displayName(banTarget)} was banned` });
      setBanTarget(null);
      setBanReason("");
      onChanged();
      void loadBanned();
    } catch (error: any) {
      toast({ title: "Couldn't ban member", description: error.message, variant: "destructive" });
    } finally {
      setBusyUser(null);
    }
  };

  const handleUnban = async (entry: BannedMember) => {
    try {
      await unbanServerMember(detail.server.id, entry.user_id);
      setBanned((prev) => prev.filter((b) => b.id !== entry.id));
      toast({ title: `${entry.display_name || entry.username} was unbanned` });
    } catch (error: any) {
      toast({ title: "Couldn't unban member", description: error.message, variant: "destructive" });
    }
  };

  const handleTimeout = async (member: ServerMember, minutes: number) => {
    setBusyUser(member.user_id);
    try {
      await timeoutServerMember(detail.server.id, member.user_id, minutes);
      toast({
        title: minutes > 0 ? `${displayName(member)} timed out` : `${displayName(member)}'s timeout removed`,
      });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't update timeout", description: error.message, variant: "destructive" });
    } finally {
      setBusyUser(null);
    }
  };

  const handleNickname = async () => {
    if (!nickTarget) return;
    setBusyUser(nickTarget.user_id);
    try {
      const value = nickValue.trim();
      await setServerMemberNickname(detail.server.id, nickTarget.user_id, value || null);
      toast({ title: value ? "Nickname updated" : "Nickname removed" });
      setNickTarget(null);
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't update nickname", description: error.message, variant: "destructive" });
    } finally {
      setBusyUser(null);
    }
  };

  const handleTransfer = async () => {
    if (!transferTarget) return;
    setBusyUser(transferTarget.user_id);
    try {
      await transferServerOwnership(detail.server.id, transferTarget.user_id);
      toast({ title: `Ownership transferred to ${displayName(transferTarget)}` });
      setTransferTarget(null);
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't transfer ownership", description: error.message, variant: "destructive" });
    } finally {
      setBusyUser(null);
    }
  };

  const toggleRole = async (m: ServerMember, roleId: string, checked: boolean) => {
    const fresh = detail.members.find((x) => x.user_id === m.user_id) || m;
    const current = new Set(memberRoleIds(fresh));
    if (checked) current.add(roleId); else current.delete(roleId);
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

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Members</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {detail.members.length} member{detail.members.length === 1 ? "" : "s"} — manage nicknames, roles and removals.
          </p>
        </div>
        <div className="relative w-56 flex-shrink-0">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search members"
            className="pl-8 h-9"
          />
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-white/[0.02] divide-y divide-white/20 overflow-hidden">
        {filtered.map((m) => {
          const isOwnerMember = detail.server.owner_id === m.user_id;
          const isSelf = m.user_id === currentUserId;
          const roles = visibleRoles(m);
          return (
            <div key={m.user_id} className="flex items-center gap-3 px-3 py-2.5 hover:bg-accent/40 transition-colors">
              <Avatar className="h-9 w-9 flex-shrink-0">
                <AvatarImage src={m.avatar_url || undefined} />
                <AvatarFallback className="text-xs">
                  {(m.display_name || m.username || "?")[0]?.toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate flex items-center gap-1.5">
                  <span className="truncate">{displayName(m)}</span>
                  {isOwnerMember && <Crown className="h-3.5 w-3.5 text-amber-500 flex-shrink-0" />}
                  {isSelf && <span className="text-[10px] text-muted-foreground flex-shrink-0">(you)</span>}
                  {isTimedOut(m) && (
                    <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-px text-[10px] font-medium text-amber-500">
                      <Clock className="h-3 w-3" />
                      Timed out
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  @{m.username}
                  {m.joined_at && ` · joined ${new Date(m.joined_at).toLocaleDateString()}`}
                </p>
                {roles.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {roles.map((r) => (
                      <span
                        key={r.id}
                        className="inline-flex items-center rounded-full px-1.5 py-px text-[10px] font-medium border"
                        style={{
                          color: r.color || undefined,
                          borderColor: r.color ? `${r.color}55` : undefined,
                          backgroundColor: r.color ? `${r.color}14` : undefined,
                        }}
                      >
                        {r.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-8 w-8 flex-shrink-0" aria-label={`Actions for ${displayName(m)}`}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {(isSelf || canManageNicknames) && (
                    <DropdownMenuItem onClick={() => { setNickTarget(m); setNickValue(m.nickname || ""); }}>
                      <Pencil className="h-4 w-4 mr-2" /> Change Nickname
                    </DropdownMenuItem>
                  )}
                  {canManageRoles && !isOwnerMember && (
                    <DropdownMenuItem onClick={() => setRolesTargetId(m.user_id)}>
                      <ShieldCheck className="h-4 w-4 mr-2" /> Manage Roles
                    </DropdownMenuItem>
                  )}
                  {isOwner && !isOwnerMember && !isSelf && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => setTransferTarget(m)}>
                        <Crown className="h-4 w-4 mr-2" /> Transfer Ownership
                      </DropdownMenuItem>
                    </>
                  )}
                  {(canKick || canBan || canTimeout) && canActOn(m) && (
                    <>
                      <DropdownMenuSeparator />
                      {canTimeout && (
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>
                            <Clock className="h-4 w-4 mr-2" /> Timeout
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            {isTimedOut(m) && (
                              <DropdownMenuItem onClick={() => void handleTimeout(m, 0)}>
                                Remove timeout
                              </DropdownMenuItem>
                            )}
                            {TIMEOUT_OPTIONS.map((option) => (
                              <DropdownMenuItem
                                key={option.minutes}
                                onClick={() => void handleTimeout(m, option.minutes)}
                              >
                                {option.label}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                      )}
                      {canKick && (
                        <DropdownMenuItem
                          className="text-destructive"
                          onClick={() => setKickTarget(m)}
                          disabled={busyUser === m.user_id}
                        >
                          <UserMinus className="h-4 w-4 mr-2" /> Remove Member
                        </DropdownMenuItem>
                      )}
                      {canBan && (
                        <DropdownMenuItem
                          className="text-destructive"
                          onClick={() => { setBanTarget(m); setBanReason(""); }}
                          disabled={busyUser === m.user_id}
                        >
                          <Ban className="h-4 w-4 mr-2" /> Ban Member
                        </DropdownMenuItem>
                      )}
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-8">No members match "{query}".</p>
        )}
      </div>

      <Dialog open={!!nickTarget} onOpenChange={(o) => !o && setNickTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Change Nickname</DialogTitle>
            <DialogDescription>
              Nicknames are only visible inside this server.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={nickValue}
            onChange={(e) => setNickValue(e.target.value)}
            maxLength={80}
            placeholder={nickTarget?.username}
            autoFocus
            onKeyDown={(e) => { if (e.key === "Enter") void handleNickname(); }}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setNickTarget(null)}>Cancel</Button>
            <Button onClick={handleNickname} disabled={busyUser === nickTarget?.user_id}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!rolesTarget} onOpenChange={(o) => !o && setRolesTargetId(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Roles for {rolesTarget ? displayName(rolesTarget) : ""}</DialogTitle>
            <DialogDescription>Toggle which roles this member has.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1 max-h-72 overflow-y-auto -mx-1 px-1">
            {customRoles.length === 0 && (
              <p className="text-sm text-muted-foreground py-3 text-center">No roles yet — create some in the Roles section.</p>
            )}
            {customRoles.map((role) => {
              const checked = rolesTarget ? memberRoleIds(rolesTarget).includes(role.id) : false;
              return (
                <label
                  key={role.id}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg px-2.5 py-2 hover:bg-accent/60 cursor-pointer",
                    busyUser === rolesTarget?.user_id && "opacity-60 pointer-events-none",
                  )}
                >
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(v) => rolesTarget && void toggleRole(rolesTarget, role.id, !!v)}
                  />
                  <span
                    className="h-3 w-3 rounded-full border border-black/10 flex-shrink-0"
                    style={{ backgroundColor: role.color || "#99aab5" }}
                  />
                  <span className="text-sm flex-1 truncate">{role.name}</span>
                </label>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRolesTargetId(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {canViewBanned && (
        <div className="space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Ban className="h-4 w-4 text-destructive" />
            Banned Users — {banned.length}
          </h3>
          {bannedLoading ? (
            <div className="flex justify-center py-6 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : banned.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
              No banned users.
            </p>
          ) : (
            <div className="rounded-xl border border-white/10 bg-white/[0.02] divide-y divide-white/20 overflow-hidden">
              {banned.map((entry) => (
                <div key={entry.id} className="flex items-center gap-3 px-3 py-2.5">
                  <Avatar className="h-9 w-9 flex-shrink-0">
                    <AvatarImage src={entry.avatar_url || undefined} />
                    <AvatarFallback className="text-xs">
                      {(entry.display_name || entry.username || "?")[0]?.toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {entry.display_name || entry.username}
                      <span className="ml-1.5 font-normal text-muted-foreground">@{entry.username}</span>
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      Banned {new Date(entry.created_at).toLocaleDateString()}
                      {entry.reason ? ` · ${entry.reason}` : ""}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="flex-shrink-0"
                    disabled={!canBan}
                    onClick={() => void handleUnban(entry)}
                  >
                    Unban
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <Dialog open={!!banTarget} onOpenChange={(o) => !o && setBanTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Ban className="h-5 w-5 text-destructive" />
              Ban {banTarget ? displayName(banTarget) : ""}?
            </DialogTitle>
            <DialogDescription>
              They&apos;ll be removed from the server and blocked from rejoining via any
              invite. You can unban them later from this page.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-1">
            <label className="text-sm font-medium" htmlFor="ban-reason">
              Reason <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Input
              id="ban-reason"
              value={banReason}
              onChange={(e) => setBanReason(e.target.value)}
              maxLength={500}
              placeholder="Why are they being banned?"
              autoFocus
              onKeyDown={(e) => { if (e.key === "Enter") void handleBan(); }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBanTarget(null)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => void handleBan()}
              disabled={busyUser === banTarget?.user_id}
            >
              {busyUser === banTarget?.user_id ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}
              Ban Member
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!kickTarget} onOpenChange={(o) => !o && setKickTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {kickTarget ? displayName(kickTarget) : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              They'll lose access to all channels and can only rejoin via a new invite.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleKick}
              disabled={busyUser === kickTarget?.user_id}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Remove Member
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!transferTarget} onOpenChange={(o) => !o && setTransferTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <Crown className="h-5 w-5 text-amber-500" />
              Transfer ownership?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {transferTarget ? displayName(transferTarget) : ""} will become the server owner.
              You'll become a regular member with the roles they have. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleTransfer} disabled={busyUser === transferTarget?.user_id}>
              Transfer Ownership
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
