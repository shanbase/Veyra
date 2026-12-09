import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "@/hooks/use-toast";
import { Loader2, ShieldCheck, Plus, Trash2, Check, X, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  listChannelOverwrites, setChannelOverwrite, deleteChannelOverwrite,
  listCategoryOverwrites, setCategoryOverwrite, deleteCategoryOverwrite,
  type ChannelOverwrite, type ServerChannel, type ServerCategory, type ServerDetail,
} from "@/lib/chat/servers";
import { PERMISSION_GROUPS, permBits } from "@/lib/chat/permissions";

type TriState = "inherit" | "allow" | "deny";

export type PermissionScope =
  | { kind: "channel"; channel: ServerChannel }
  | { kind: "category"; category: ServerCategory };

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: PermissionScope;
  detail: ServerDetail;
  onChanged: () => void;
}

interface EditorTarget {
  key: string;
  label: string;
  roleId?: string;
  memberId?: string;
  existing?: ChannelOverwrite;
}

export function ChannelPermissionsDialog({ open, onOpenChange, scope, detail, onChanged }: Props) {
  const isCategory = scope.kind === "category";
  const scopeId = isCategory ? scope.category.id : scope.channel.id;
  const scopeLabel = isCategory ? scope.category.name : `#${scope.channel.name}`;
  const [overwrites, setOverwrites] = useState<ChannelOverwrite[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [allow, setAllow] = useState<bigint>(0n);
  const [deny, setDeny] = useState<bigint>(0n);

  const refresh = async () => {
    setLoading(true);
    try {
      setOverwrites(
        isCategory
          ? await listCategoryOverwrites(scopeId)
          : await listChannelOverwrites(scopeId),
      );
    } catch (error: any) {
      toast({ title: "Couldn't load permissions", description: error.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setEditor(null);
      setAllow(0n);
      setDeny(0n);
      void refresh();
    }
  }, [open, scopeId, isCategory]);

  const customRoles = useMemo(
    () => detail.roles.filter((r) => !r.is_everyone).sort((a, b) => b.position - a.position),
    [detail.roles],
  );

  const everyoneRole = useMemo(
    () => detail.roles.find((r) => r.is_everyone),
    [detail.roles],
  );

  const availableTargets = useMemo<EditorTarget[]>(() => {
    const used = new Set(overwrites.map((o) => (o.role_id ? `r:${o.role_id}` : `m:${o.member_id}`)));
    const list: EditorTarget[] = [];
    if (everyoneRole && !used.has(`r:${everyoneRole.id}`)) {
      list.push({ key: `r:${everyoneRole.id}`, label: "@everyone", roleId: everyoneRole.id });
    }
    for (const role of customRoles) {
      const key = `r:${role.id}`;
      if (!used.has(key)) list.push({ key, label: `@${role.name}`, roleId: role.id });
    }
    for (const m of detail.members) {
      if (detail.server.owner_id === m.user_id) continue;
      const key = `m:${m.user_id}`;
      if (!used.has(key)) list.push({ key, label: `@${m.nickname || m.display_name || m.username}`, memberId: m.user_id });
    }
    return list;
  }, [overwrites, customRoles, everyoneRole, detail.members, detail.server.owner_id]);

  const stateFor = (bit: bigint): TriState => {
    if ((deny & bit) === bit) return "deny";
    if ((allow & bit) === bit) return "allow";
    return "inherit";
  };

  const cycle = (bit: bigint) => {
    const state = stateFor(bit);
    const next: TriState = state === "inherit" ? "allow" : state === "allow" ? "deny" : "inherit";
    setAllow((prev) => {
      let a = prev & ~bit;
      if (next === "allow") a |= bit;
      return a;
    });
    setDeny((prev) => {
      let d = prev & ~bit;
      if (next === "deny") d |= bit;
      return d;
    });
  };

  const openEditor = (target: EditorTarget) => {
    setEditor(target);
    setAllow(target.existing ? permBits(target.existing.allow) : 0n);
    setDeny(target.existing ? permBits(target.existing.deny) : 0n);
  };

  const handleSave = async () => {
    if (!editor || saving) return;
    setSaving(true);
    try {
      const target = editor.roleId ? { role_id: editor.roleId } : { member_id: editor.memberId! };
      if (isCategory) {
        await setCategoryOverwrite(scopeId, target, allow, deny);
      } else {
        await setChannelOverwrite(scopeId, target, allow, deny);
      }
      toast({ title: "Permissions saved" });
      setEditor(null);
      await refresh();
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't save permissions", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (overwrite: ChannelOverwrite) => {
    try {
      if (isCategory) {
        await deleteCategoryOverwrite(overwrite.id);
      } else {
        await deleteChannelOverwrite(overwrite.id);
      }
      toast({ title: "Permissions reset" });
      await refresh();
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't remove permissions", description: error.message, variant: "destructive" });
    }
  };

  const targetLabel = (o: ChannelOverwrite) => {
    if (o.role_id) {
      const role = detail.roles.find((r) => r.id === o.role_id);
      return `@${role?.name || "role"}`;
    }
    const m = detail.members.find((mm) => mm.user_id === o.member_id);
    return `@${m?.nickname || m?.display_name || m?.username || "member"}`;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5" /> Permissions — {scopeLabel}
          </DialogTitle>
          <DialogDescription>
            {isCategory
              ? "Allow or deny specific permissions for roles and members in every channel in this category. Channel-level overrides still win."
              : "Allow or deny specific permissions for roles and members in this channel."}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="flex-1 -mx-6 px-6">
          <div className="space-y-4 py-2">
            {loading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : (
              <>
                {overwrites.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Overrides</p>
                    {overwrites.map((o) => {
                      const key = o.role_id ? `r:${o.role_id}` : `m:${o.member_id}`;
                      const isEditing = editor?.key === key;
                      return (
                        <div key={o.id} className={cn("rounded-lg border border-border", isEditing && "border-primary/50")}>
                          <div className="flex items-center gap-2 px-3 py-2">
                            {o.member_id && (
                              <Avatar className="h-5 w-5">
                                <AvatarImage src={o.member_avatar_url || undefined} />
                                <AvatarFallback className="text-[8px]">{(o.member_display_name || o.member_username || "?")[0]}</AvatarFallback>
                              </Avatar>
                            )}
                            {o.role_id && (
                              <span
                                className="h-3 w-3 rounded-full"
                                style={{ backgroundColor: o.role_color || "#99aab5" }}
                              />
                            )}
                            <span className="text-sm flex-1 truncate">{targetLabel(o)}</span>
                            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => openEditor({
                              key, label: targetLabel(o),
                              roleId: o.role_id || undefined, memberId: o.member_id || undefined, existing: o,
                            })}>
                              Edit
                            </Button>
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive" onClick={() => handleDelete(o)}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {editor ? (
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-3">
                    <p className="text-sm font-medium">Permissions for {editor.label}</p>
                    {PERMISSION_GROUPS.map((group) => (
                      <div key={group.title}>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">{group.title}</p>
                        <div className="grid grid-cols-1 gap-0.5">
                          {group.perms.map((perm) => {
                            const state = stateFor(perm.bit);
                            return (
                              <button
                                key={perm.bit.toString()}
                                type="button"
                                onClick={() => cycle(perm.bit)}
                                className="flex items-center gap-2 rounded px-1.5 py-1 text-left text-sm hover:bg-accent transition-colors"
                              >
                                <span className={cn(
                                  "h-5 w-5 rounded flex items-center justify-center border flex-shrink-0",
                                  state === "allow" && "bg-emerald-500/20 border-emerald-500/50 text-emerald-500",
                                  state === "deny" && "bg-red-500/20 border-red-500/50 text-red-500",
                                  state === "inherit" && "border-border text-muted-foreground",
                                )}>
                                  {state === "allow" ? <Check className="h-3 w-3" /> : state === "deny" ? <X className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                                </span>
                                <span className="flex-1">{perm.label}</span>
                                <span className="text-[10px] text-muted-foreground w-12 text-right">
                                  {state === "inherit" ? "Inherit" : state === "allow" ? "Allow" : "Deny"}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" size="sm" onClick={() => setEditor(null)}>Cancel</Button>
                      <Button size="sm" onClick={handleSave} disabled={saving}>
                        {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                        Save
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Add Override</p>
                    <Select value="" onValueChange={(v) => {
                      const t = availableTargets.find((x) => x.key === v);
                      if (t) openEditor(t);
                    }}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select a role or member…" />
                      </SelectTrigger>
                      <SelectContent>
                        {availableTargets.some((t) => t.roleId) && (
                          <div className="px-2 py-1 text-[10px] font-semibold uppercase text-muted-foreground">Roles</div>
                        )}
                        {availableTargets.filter((t) => t.roleId).map((t) => (
                          <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>
                        ))}
                        <div className="px-2 py-1 text-[10px] font-semibold uppercase text-muted-foreground">Members</div>
                        {detail.members.filter((m) => detail.server.owner_id !== m.user_id).map((m) => (
                          <SelectItem key={`m:${m.user_id}`} value={`m:${m.user_id}`}>
                            @{m.nickname || m.display_name || m.username}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      Inherit uses the permissions synced from roles. Allow/deny override them for this channel only.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </ScrollArea>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
