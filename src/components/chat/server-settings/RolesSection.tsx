import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, Plus, Trash2, ShieldCheck, ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  createServerRole, updateServerRole, deleteServerRole,
  type ServerDetail, type ServerRole,
} from "@/lib/chat/servers";
import { PERMISSION_GROUPS, permBits } from "@/lib/chat/permissions";
import { RoleMembersEditor } from "./RoleMembersEditor";

const ROLE_COLORS = [
  "#99aab5", "#f0b232", "#eb459e", "#ed4245", "#5865f2",
  "#57f287", "#fee75c", "#ff73fa", "#1abcfe", "#ffffff",
];

function PermissionMatrix({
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
    <div className="space-y-4">
      {PERMISSION_GROUPS.map((group) => (
        <div key={group.title}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">{group.title}</p>
          <div className="rounded-lg border border-border divide-y divide-border overflow-hidden">
            {group.perms.map((perm) => {
              const on = (bits & perm.bit) === perm.bit;
              return (
                <button
                  key={perm.bit.toString()}
                  type="button"
                  disabled={disabled}
                  onClick={() => toggle(perm.bit)}
                  className={cn(
                    "flex w-full items-center gap-3 px-3 py-2 text-left text-sm transition-colors",
                    disabled ? "opacity-60 cursor-not-allowed" : "hover:bg-accent",
                    on && "bg-accent/40",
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

interface RolesSectionProps {
  detail: ServerDetail;
  canManage: boolean;
  onChanged: () => void;
}

export function RolesSection({ detail, canManage, onChanged }: RolesSectionProps) {
  const isMobile = useIsMobile();
  const [roles, setRoles] = useState<ServerRole[]>(detail.roles);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<RoleFormState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const everyoneRole = useMemo(() => roles.find((r) => r.is_everyone), [roles]);
  const customRoles = useMemo(
    () => roles.filter((r) => !r.is_everyone).sort((a, b) => b.position - a.position),
    [roles],
  );
  // Keep local list in sync when the server detail refreshes.
  const [prevRoles, setPrevRoles] = useState(detail.roles);
  if (detail.roles !== prevRoles) {
    setPrevRoles(detail.roles);
    setRoles(detail.roles);
  }

  const selectedRole = customRoles.find((r) => r.id === selectedId) || null;

  const openRole = (role: ServerRole) => {
    setSelectedId(role.id);
    setForm({
      id: role.id, name: role.name, color: role.color,
      permissions: permBits(role.permissions), hoist: role.hoist, mentionable: role.mentionable,
    });
    setDirty(false);
  };

  const startCreate = () => {
    setSelectedId(null);
    setForm({ id: null, name: "", color: null, permissions: 0n, hoist: false, mentionable: false });
    setDirty(true);
  };

  const update = (patch: Partial<RoleFormState>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setDirty(true);
  };

  const handleSave = async () => {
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
        toast({ title: "Role updated" });
      } else {
        await createServerRole(detail.server.id, name, {
          color: form.color || undefined,
          permissions: form.permissions.toString(),
          hoist: form.hoist,
          mentionable: form.mentionable,
        });
        toast({ title: "Role created" });
      }
      setDirty(false);
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't save role", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!form?.id) return;
    setDeleting(true);
    try {
      await deleteServerRole(form.id);
      toast({ title: `Deleted ${form.name}` });
      setForm(null);
      setSelectedId(null);
      setDirty(false);
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't delete role", description: error.message, variant: "destructive" });
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const roleRow = (role: ServerRole | null, isEveryone: boolean, isSelected: boolean, onClick: () => void) => (
    <button
      key={role?.id ?? "new"}
      type="button"
      onClick={onClick}
      className={cn(
        "w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors",
        isSelected ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/50",
      )}
    >
      <span
        className="h-4 w-4 rounded-full flex-shrink-0 border border-black/10"
        style={{ backgroundColor: role?.color || "#99aab5" }}
      />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium truncate">
          {role ? role.name : "New Role"}
          {isEveryone && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">@everyone</span>}
        </span>
        {role && (
          <span className="block text-[11px] text-muted-foreground">
            {detail.members.filter((m) => (m.role_ids || []).includes(role.id)).length} members
          </span>
        )}
      </span>
    </button>
  );

  const editor = form ? (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        {isMobile && selectedId && (
          <Button variant="ghost" size="sm" onClick={() => { setSelectedId(null); setForm(null); setDirty(false); }}>
            <ChevronLeft className="h-4 w-4 mr-1" /> Roles
          </Button>
        )}
        <h3 className="text-base font-semibold">{form.id ? "Edit Role" : "Create Role"}</h3>
        {dirty && <span className="text-[11px] text-amber-500">Unsaved changes</span>}
      </div>

      <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
        <div className="space-y-1.5">
          <Label htmlFor="role-name">Role Name</Label>
          <Input
            id="role-name"
            value={form.name}
            maxLength={100}
            onChange={(e) => update({ name: e.target.value })}
            placeholder="e.g. Moderator"
            disabled={!canManage}
          />
        </div>
        <div className="space-y-1.5">
          <Label>Color</Label>
          <div className="flex flex-wrap gap-1.5 pt-1.5">
            {ROLE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                disabled={!canManage}
                onClick={() => update({ color: form.color === c ? null : c })}
                className={cn(
                  "h-6 w-6 rounded-full border-2 transition-transform",
                  form.color === c ? "border-foreground scale-110" : "border-transparent hover:scale-105",
                  !canManage && "opacity-50 cursor-not-allowed",
                )}
                style={{ backgroundColor: c }}
                aria-label={`Color ${c}`}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-5">
        <label className={cn("flex items-center gap-2 text-sm", canManage ? "cursor-pointer" : "opacity-60")}>
          <Checkbox checked={form.hoist} disabled={!canManage} onCheckedChange={(v) => update({ hoist: !!v })} />
          Hoist separately
        </label>
        <label className={cn("flex items-center gap-2 text-sm", canManage ? "cursor-pointer" : "opacity-60")}>
          <Checkbox checked={form.mentionable} disabled={!canManage} onCheckedChange={(v) => update({ mentionable: !!v })} />
          Mentionable
        </label>
      </div>

      <div>
        <h4 className="text-sm font-semibold mb-2">Permissions</h4>
        <PermissionMatrix
          bits={form.permissions}
          disabled={!canManage}
          onChange={(p) => update({ permissions: p })}
        />
      </div>

      {form.id && selectedRole && (
        <RoleMembersEditor
          detail={detail}
          role={selectedRole}
          canManage={canManage}
          onChanged={onChanged}
        />
      )}

      {canManage && (
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
          {form.id ? (
            <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-4 w-4 mr-1" /> Delete Role
            </Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => { setForm(null); setSelectedId(null); setDirty(false); }}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving || !form.name.trim() || !dirty && !!form.id}>
              {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              {form.id ? "Save" : "Create Role"}
            </Button>
          </div>
        </div>
      )}
    </div>
  ) : (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Roles</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Roles group permissions and let you decorate members.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={startCreate}>
            <Plus className="h-4 w-4 mr-1" /> Create Role
          </Button>
        )}
      </div>
      {everyoneRole && (
        <div className="rounded-lg border border-border p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">Default Permissions</p>
          <div className="opacity-80">
            <PermissionMatrix bits={permBits(everyoneRole.permissions)} onChange={() => {}} disabled />
          </div>
        </div>
      )}
      {!isMobile && (
        <div className="text-sm text-muted-foreground">
          Select a role to edit it, or create a new one.
        </div>
      )}
    </div>
  );

  const listPane = (
    <div className="space-y-1">
      {everyoneRole && roleRow(everyoneRole, true, false, () => {})}
      {customRoles.map((role) =>
        roleRow(role, false, selectedId === role.id, () => canManage && openRole(role)),
      )}
      {customRoles.length === 0 && (
        <p className="text-sm text-muted-foreground px-3 py-4 text-center">No custom roles yet.</p>
      )}
    </div>
  );

  return (
    <div>
      {/* Mobile: list → editor drill-down */}
      {isMobile ? (
        form ? editor : (
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold">Roles</h2>
                <p className="text-sm text-muted-foreground mt-0.5">
                  {customRoles.length} role{customRoles.length === 1 ? "" : "s"}
                </p>
              </div>
              {canManage && (
                <Button size="sm" onClick={startCreate}>
                  <Plus className="h-4 w-4 mr-1" /> New
                </Button>
              )}
            </div>
            <div className="rounded-lg border border-border p-2">{listPane}</div>
          </div>
        )
      ) : (
        <div className="flex gap-6 items-start">
          {/* Role list */}
          <div className="w-64 flex-shrink-0 space-y-4">
            <div>
              <h2 className="text-lg font-semibold">Roles</h2>
              <p className="text-sm text-muted-foreground mt-0.5">
                {customRoles.length} role{customRoles.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-lg border border-border p-2 space-y-1">{listPane}</div>
            {canManage && !form && (
              <Button variant="outline" size="sm" className="w-full" onClick={startCreate}>
                <Plus className="h-4 w-4 mr-1" /> Create Role
              </Button>
            )}
          </div>
          {/* Editor pane */}
          <div className="flex-1 min-w-0">
            {editor}
          </div>
        </div>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-destructive" />
              Delete {form?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Members will lose this role and its permissions. Channel-specific permission
              overrides for this role will also be removed. This cannot be undone.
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
              Delete Role
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
