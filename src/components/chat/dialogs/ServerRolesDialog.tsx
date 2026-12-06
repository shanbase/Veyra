import { useEffect, useMemo, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { toast } from "@/hooks/use-toast";
import { Loader2, Shield, Plus, Pencil, Trash2, ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  createServerRole, updateServerRole, deleteServerRole, setServerMemberRoles,
  type ServerDetail, type ServerRole,
} from "@/lib/chat/servers";
import { PERMISSION_GROUPS, PERMISSIONS, hasPerm, permBits } from "@/lib/chat/permissions";

const ROLE_COLORS = [
  "#99aab5", "#f0b232", "#eb459e", "#ed4245", "#5865f2",
  "#57f287", "#fee75c", "#ff73fa", "#1abcfe", "#ffffff",
];

export function PermissionMatrix({
  bits,
  onChange,
  disabled,
}: {
  bits: bigint;
  onChange: (next: bigint) => void;
  disabled?: boolean;
}) {
  const toggle = (bit: bigint) => {
    if (disabled) return;
    onChange((bits & bit) === bit ? bits & ~bit : bits | bit);
  };
  return (
    <div className="space-y-3">
      {PERMISSION_GROUPS.map((group) => (
        <div key={group.title}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">{group.title}</p>
          <div className="grid grid-cols-1 gap-0.5">
            {group.perms.map((perm) => {
              const on = (bits & perm.bit) === perm.bit;
              return (
                <button
                  key={perm.bit.toString()}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggle(perm.bit)}
                  className={cn(
                    "flex items-center gap-2 rounded px-1.5 py-1 text-left text-sm transition-colors",
                    disabled ? "opacity-60 cursor-not-allowed" : "hover:bg-accent",
                  )}
                >
                  <Checkbox checked={on} disabled={disabled} className="pointer-events-none" />
                  <span className="flex-1">{perm.label}</span>
                  {perm.hint && <span className="text-[10px] text-muted-foreground">{perm.hint}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

interface RoleFormState {
  id: string | null;
  name: string;
  color: string | null;
  permissions: bigint;
  hoist: boolean;
  mentionable: boolean;
}

const EMPTY_FORM: RoleFormState = {
  id: null, name: "", color: null, permissions: 0n, hoist: false, mentionable: false,
};

interface ServerRolesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: ServerDetail;
  onUpdated: () => void;
}

export function ServerRolesDialog({ open, onOpenChange, detail, onUpdated }: ServerRolesDialogProps) {
  const canManage = detail.is_owner || hasPerm(permBits(detail.my_permissions), PERMISSIONS.MANAGE_ROLES);
  const [roles, setRoles] = useState<ServerRole[]>(detail.roles);
  const [form, setForm] = useState<RoleFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [memberRoles, setMemberRoles] = useState<Record<string, Set<string>>>({});
  const [expandedMember, setExpandedMember] = useState<string | null>(null);
  const [showMembers, setShowMembers] = useState(false);

  useEffect(() => {
    setRoles(detail.roles);
    const map: Record<string, Set<string>> = {};
    for (const m of detail.members) map[m.user_id] = new Set(m.role_ids || []);
    setMemberRoles(map);
  }, [detail, open]);

  const everyoneRole = useMemo(() => roles.find((r) => r.is_everyone), [roles]);
  const customRoles = useMemo(
    () => roles.filter((r) => !r.is_everyone).sort((a, b) => b.position - a.position),
    [roles],
  );

  const memberCountFor = (roleId: string) =>
    detail.members.filter((m) => (m.role_ids || []).includes(roleId)).length;

  const handleSaveRole = async () => {
    if (!form || saving) return;
    const name = form.name.trim();
    if (!name) return;
    setSaving(true);
    try {
      if (form.id) {
        await updateServerRole(form.id, {
          name,
          color: form.color,
          permissions: form.permissions.toString(),
          hoist: form.hoist,
          mentionable: form.mentionable,
        });
      } else {
        await createServerRole(detail.server.id, name, {
          color: form.color || undefined,
          permissions: form.permissions.toString(),
          hoist: form.hoist,
          mentionable: form.mentionable,
        });
      }
      toast({ title: form.id ? "Role updated" : "Role created" });
      setForm(null);
      onUpdated();
    } catch (error: any) {
      toast({ title: "Couldn't save role", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRole = async (role: ServerRole) => {
    try {
      await deleteServerRole(role.id);
      toast({ title: `Deleted ${role.name}` });
      onUpdated();
    } catch (error: any) {
      toast({ title: "Couldn't delete role", description: error.message, variant: "destructive" });
    }
  };

  const toggleMemberRole = async (userId: string, roleId: string, checked: boolean) => {
    const current = new Set(memberRoles[userId] || []);
    if (checked) current.add(roleId); else current.delete(roleId);
    setMemberRoles((prev) => ({ ...prev, [userId]: current }));
    try {
      await setServerMemberRoles(detail.server.id, userId, [...current]);
      onUpdated();
    } catch (error: any) {
      toast({ title: "Couldn't update roles", description: error.message, variant: "destructive" });
      onUpdated(); // revert from server state
    }
  };

  const renderRoleRow = (role: ServerRole, isEveryone: boolean) => (
    <div key={role.id} className="rounded-lg border border-border">
      <div className="flex items-center gap-2 px-3 py-2">
        <span
          className="h-3.5 w-3.5 rounded-full flex-shrink-0 border border-black/10"
          style={{ backgroundColor: role.color || "#99aab5" }}
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate flex items-center gap-1.5">
            {role.name}
            {isEveryone && <span className="text-[10px] text-muted-foreground font-normal">@everyone</span>}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {memberCountFor(role.id)} member{memberCountFor(role.id) === 1 ? "" : "s"}
            {role.hoist && " · hoisted"}
            {role.mentionable && " · mentionable"}
          </p>
        </div>
        {canManage && !isEveryone && (
          <>
            <Button
              variant="ghost" size="sm" className="h-7 w-7 p-0"
              onClick={() => setForm({
                id: role.id, name: role.name, color: role.color,
                permissions: permBits(role.permissions), hoist: role.hoist, mentionable: role.mentionable,
              })}
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive" onClick={() => handleDeleteRole(role)}>
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
      </div>
      {isEveryone && everyoneRole && (
        <details className="border-t border-border px-3 py-2">
          <summary className="text-xs text-muted-foreground cursor-pointer select-none">View permissions</summary>
          <div className="mt-2 opacity-80">
            <PermissionMatrix bits={permBits(everyoneRole.permissions)} onChange={() => {}} disabled />
          </div>
        </details>
      )}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5" /> Roles
          </DialogTitle>
          <DialogDescription>
            {canManage ? "Manage roles and member assignments." : "Roles in this server."}
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="flex-1 -mx-6 px-6">
          <div className="space-y-4 py-2">
            {everyoneRole && renderRoleRow(everyoneRole, true)}
            {customRoles.map((role) => renderRoleRow(role, false))}

            {canManage && !form && (
              <Button variant="outline" size="sm" className="w-full" onClick={() => setForm({ ...EMPTY_FORM })}>
                <Plus className="h-4 w-4 mr-1" /> Create Role
              </Button>
            )}

            {form && (
              <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-3">
                <p className="text-sm font-medium">{form.id ? "Edit Role" : "New Role"}</p>
                <div className="grid grid-cols-[1fr_auto] gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="role-name" className="text-xs">Name</Label>
                    <Input
                      id="role-name" value={form.name} maxLength={100}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      placeholder="Role name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Color</Label>
                    <div className="flex gap-1 pt-1">
                      {ROLE_COLORS.map((c) => (
                        <button
                          key={c} type="button"
                          onClick={() => setForm({ ...form, color: form.color === c ? null : c })}
                          className={cn(
                            "h-5 w-5 rounded-full border-2 transition-transform",
                            form.color === c ? "border-foreground scale-110" : "border-transparent hover:scale-105",
                          )}
                          style={{ backgroundColor: c }}
                          aria-label={`Color ${c}`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex gap-4">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox checked={form.hoist} onCheckedChange={(v) => setForm({ ...form, hoist: !!v })} />
                    Hoist separately
                  </label>
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox checked={form.mentionable} onCheckedChange={(v) => setForm({ ...form, mentionable: !!v })} />
                    Mentionable
                  </label>
                </div>
                <PermissionMatrix bits={form.permissions} onChange={(p) => setForm({ ...form, permissions: p })} />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setForm(null)}>Cancel</Button>
                  <Button size="sm" onClick={handleSaveRole} disabled={saving || !form.name.trim()}>
                    {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                    {form.id ? "Save" : "Create"}
                  </Button>
                </div>
              </div>
            )}

            {/* Member role assignment */}
            {canManage && (
              <div className="rounded-lg border border-border">
                <button
                  type="button"
                  className="flex items-center gap-2 w-full px-3 py-2 text-sm font-medium"
                  onClick={() => setShowMembers((v) => !v)}
                >
                  {showMembers ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  Assign Roles to Members
                </button>
                {showMembers && (
                  <div className="border-t border-border divide-y divide-border max-h-64 overflow-y-auto">
                    {detail.members.map((m) => {
                      const isOwner = detail.server.owner_id === m.user_id;
                      const open = expandedMember === m.user_id;
                      return (
                        <div key={m.user_id}>
                          <button
                            type="button"
                            className="flex items-center gap-2 w-full px-3 py-2 text-left hover:bg-accent/50"
                            onClick={() => setExpandedMember(open ? null : m.user_id)}
                          >
                            <Avatar className="h-6 w-6">
                              <AvatarImage src={m.avatar_url || undefined} />
                              <AvatarFallback className="text-[10px]">{(m.display_name || m.username)[0]?.toUpperCase()}</AvatarFallback>
                            </Avatar>
                            <span className="text-sm flex-1 truncate">{m.nickname || m.display_name || m.username}</span>
                            {isOwner && <span className="text-[10px] text-amber-500">Owner</span>}
                            {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </button>
                          {open && (
                            <div className="px-3 pb-2 pl-11 space-y-1">
                              {isOwner ? (
                                <p className="text-xs text-muted-foreground py-1">The owner has all permissions.</p>
                              ) : customRoles.map((role) => (
                                <label key={role.id} className="flex items-center gap-2 text-sm py-0.5 cursor-pointer">
                                  <Checkbox
                                    checked={(memberRoles[m.user_id] || new Set()).has(role.id)}
                                    onCheckedChange={(v) => toggleMemberRole(m.user_id, role.id, !!v)}
                                  />
                                  <span
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{ backgroundColor: role.color || "#99aab5" }}
                                  />
                                  {role.name}
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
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
