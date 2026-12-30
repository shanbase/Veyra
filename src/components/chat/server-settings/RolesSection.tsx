import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, Plus, Trash2, ShieldCheck, ChevronLeft, GripVertical, ArrowUpDown, Users, Palette, Lock, Search, ImagePlus } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  createServerRole, updateServerRole, deleteServerRole, reorderServerRoles,
  type ServerDetail, type ServerRole,
} from "@/lib/chat/servers";
import { PERMISSION_GROUPS, PERMISSIONS, permBits } from "@/lib/chat/permissions";
import { RoleMembersEditor } from "./RoleMembersEditor";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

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
          <div className="rounded-xl border border-white/10 bg-white/[0.02] divide-y divide-white/20 overflow-hidden">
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
  icon_url: string | null;
  permissions: bigint;
  hoist: boolean;
  mentionable: boolean;
}

interface RolesSectionProps {
  detail: ServerDetail;
  canManage: boolean;
  onChanged: () => void;
}

type EditorTab = "display" | "permissions" | "members";

function memberCount(detail: ServerDetail, roleId: string): number {
  return detail.members.filter((m) => (m.role_ids || []).includes(roleId)).length;
}

function RoleListIcon({ role }: { role: ServerRole }) {
  const signed = useSignedChatUrl(role.icon_url || null);
  if (signed) {
    return <img src={signed} alt="" className="h-4 w-4 flex-shrink-0 rounded-full object-cover border border-black/10" />;
  }
  return (
    <span
      className="h-4 w-4 rounded-full flex-shrink-0 border border-black/10"
      style={{ backgroundColor: role.color || "#99aab5" }}
    />
  );
}

function RoleIconPreview({ iconUrl, color }: { iconUrl: string | null; color: string | null }) {
  const signed = useSignedChatUrl(iconUrl);
  if (signed) {
    return <img src={signed} alt="" className="h-11 w-11 flex-shrink-0 rounded-full object-cover border border-border" />;
  }
  return (
    <span
      className="h-11 w-11 flex-shrink-0 rounded-full border border-border"
      style={{ backgroundColor: color || "#99aab5" }}
    />
  );
}

function SortableRoleRow({
  role,
  count,
  selected,
  canManage,
  onSelect,
}: {
  role: ServerRole;
  count: number;
  selected: boolean;
  canManage: boolean;
  onSelect: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: role.id, disabled: !canManage });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 20 : undefined,
    opacity: isDragging ? 0.9 : undefined,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-1 rounded-lg pr-2 transition-colors",
        selected ? "bg-sidebar-accent ring-1 ring-primary/40" : "hover:bg-sidebar-accent/50",
        isDragging && "shadow-lg bg-sidebar-accent",
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={!canManage}
        aria-label={canManage ? `Drag to reorder ${role.name}` : `${role.name} (read-only)`}
        title={canManage ? "Drag to reorder priority" : undefined}
        className={cn(
          "h-9 w-6 flex items-center justify-center flex-shrink-0 touch-none",
          canManage ? "cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground" : "text-muted-foreground/40 cursor-not-allowed",
        )}
      >
        {canManage ? <GripVertical className="h-4 w-4" /> : <Lock className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        onClick={onSelect}
        className="flex flex-1 items-center gap-2.5 py-2 text-left min-w-0"
      >
        <RoleListIcon role={role} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium truncate">{role.name}</span>
          <span className="block text-[11px] text-muted-foreground">
            {count} member{count === 1 ? "" : "s"}
          </span>
        </span>
        {role.hoist && (
          <span className="text-[9px] font-semibold uppercase tracking-wide text-muted-foreground border border-border rounded px-1 py-0.5 flex-shrink-0">
            Hoisted
          </span>
        )}
      </button>
    </div>
  );
}

export function RolesSection({ detail, canManage, onChanged }: RolesSectionProps) {
  const isMobile = useIsMobile();
  const { user } = useAuth();
  const iconInputRef = useRef<HTMLInputElement>(null);
  const [iconUploading, setIconUploading] = useState(false);
  const [roles, setRoles] = useState<ServerRole[]>(detail.roles);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<RoleFormState | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [tab, setTab] = useState<EditorTab>("display");
  const [reorderSaving, setReorderSaving] = useState(false);
  const [roleQuery, setRoleQuery] = useState("");

  const everyoneRole = useMemo(() => roles.find((r) => r.is_everyone), [roles]);
  const customRoles = useMemo(
    () => roles.filter((r) => !r.is_everyone).sort((a, b) => b.position - a.position),
    [roles],
  );

  const [prevRoles, setPrevRoles] = useState(detail.roles);
  if (detail.roles !== prevRoles) {
    setPrevRoles(detail.roles);
    setRoles(detail.roles);
  }

  const filteredRoles = useMemo(() => {
    const q = roleQuery.trim().toLowerCase();
    if (!q) return customRoles;
    return customRoles.filter((r) => r.name.toLowerCase().includes(q));
  }, [customRoles, roleQuery]);

  const PERMISSION_PRESETS = [
    { label: "None", bits: 0n },
    {
      label: "Basic",
      bits:
        PERMISSIONS.VIEW_CHANNEL |
        PERMISSIONS.SEND_MESSAGES |
        PERMISSIONS.ADD_REACTIONS |
        PERMISSIONS.EMBED_LINKS |
        PERMISSIONS.ATTACH_FILES |
        PERMISSIONS.READ_MESSAGE_HISTORY |
        PERMISSIONS.USE_EXTERNAL_EMOJIS |
        PERMISSIONS.CREATE_PUBLIC_THREADS |
        PERMISSIONS.CREATE_PRIVATE_THREADS |
        PERMISSIONS.SEND_MESSAGES_IN_THREADS |
        PERMISSIONS.CHANGE_NICKNAME,
    },
    {
      label: "Moderator",
      bits:
        PERMISSIONS.VIEW_CHANNEL |
        PERMISSIONS.SEND_MESSAGES |
        PERMISSIONS.ADD_REACTIONS |
        PERMISSIONS.EMBED_LINKS |
        PERMISSIONS.ATTACH_FILES |
        PERMISSIONS.READ_MESSAGE_HISTORY |
        PERMISSIONS.USE_EXTERNAL_EMOJIS |
        PERMISSIONS.CREATE_PUBLIC_THREADS |
        PERMISSIONS.CREATE_PRIVATE_THREADS |
        PERMISSIONS.SEND_MESSAGES_IN_THREADS |
        PERMISSIONS.CHANGE_NICKNAME |
        PERMISSIONS.MANAGE_MESSAGES |
        PERMISSIONS.MANAGE_NICKNAMES |
        PERMISSIONS.KICK_MEMBERS |
        PERMISSIONS.BAN_MEMBERS |
        PERMISSIONS.VIEW_AUDIT_LOG |
        PERMISSIONS.MENTION_EVERYONE |
        PERMISSIONS.MODERATE_MEMBERS,
    },
    { label: "Administrator", bits: PERMISSIONS.ADMINISTRATOR },
  ];

  const selectedRole = customRoles.find((r) => r.id === selectedId) || null;
  const isEditingEveryone = selectedId === (everyoneRole?.id ?? null) && !!everyoneRole;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const openRole = (role: ServerRole) => {
    setSelectedId(role.id);
    setTab("display");
    setForm({
      id: role.id, name: role.name, color: role.color, icon_url: role.icon_url || null,
      permissions: permBits(role.permissions), hoist: role.hoist, mentionable: role.mentionable,
    });
    setDirty(false);
  };

  const openEveryone = () => {
    if (!everyoneRole) return;
    setSelectedId(everyoneRole.id);
    setTab("permissions");
    setForm({
      id: everyoneRole.id, name: everyoneRole.name, color: everyoneRole.color, icon_url: everyoneRole.icon_url || null,
      permissions: permBits(everyoneRole.permissions), hoist: everyoneRole.hoist, mentionable: everyoneRole.mentionable,
    });
    setDirty(false);
  };

  const startCreate = () => {
    setSelectedId(null);
    setTab("display");
    setForm({ id: null, name: "", color: null, icon_url: null, permissions: 0n, hoist: false, mentionable: false });
    setDirty(true);
  };

  const closeEditor = () => {
    setForm(null);
    setSelectedId(null);
    setDirty(false);
    setTab("display");
  };

  const update = (patch: Partial<RoleFormState>) => {
    setForm((f) => (f ? { ...f, ...patch } : f));
    setDirty(true);
  };

  const handleIconPick = async (file: File | undefined) => {
    if (!file || !user?.id) return;
    setIconUploading(true);
    try {
      const compressed = await compressImageForUpload(file);
      const ext = compressed.name.split(".").pop() || "webp";
      const fileName = `${user.id}/global/role-icons/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const url = await uploadChatMedia("chat-images", fileName, compressed);
      update({ icon_url: url });
    } catch (error: any) {
      toast({ title: "Role icon upload failed", description: error.message, variant: "destructive" });
    } finally {
      setIconUploading(false);
      if (iconInputRef.current) iconInputRef.current.value = "";
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id || !canManage || reorderSaving) return;
    const oldIndex = customRoles.findIndex((r) => r.id === active.id);
    const newIndex = customRoles.findIndex((r) => r.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;

    const nextOrder = arrayMove(customRoles, oldIndex, newIndex);
    const n = nextOrder.length;
    const optimistic: ServerRole[] = nextOrder.map((r, i) => ({ ...r, position: n - i }));
    const previous = roles;
    setRoles([...optimistic, ...(everyoneRole ? [everyoneRole] : [])]);

    setReorderSaving(true);
    try {
      await reorderServerRoles(detail.server.id, nextOrder.map((r) => r.id));
      toast({ title: "Role order saved" });
      onChanged();
    } catch (error: any) {
      setRoles(previous);
      toast({ title: "Couldn't save role order", description: error.message, variant: "destructive" });
    } finally {
      setReorderSaving(false);
    }
  };

  const handleSave = async () => {
    if (!form || saving) return;
    if (isEditingEveryone) {
      setSaving(true);
      try {
        await updateServerRole(form.id!, { permissions: form.permissions.toString() });
        toast({ title: "@everyone permissions updated" });
        setDirty(false);
        onChanged();
      } catch (error: any) {
        toast({ title: "Couldn't save permissions", description: error.message, variant: "destructive" });
      } finally {
        setSaving(false);
      }
      return;
    }
    const name = form.name.trim();
    if (!name) return;
    setSaving(true);
    try {
      if (form.id) {
        await updateServerRole(form.id, {
          name,
          color: form.color,
          icon_url: form.icon_url,
          permissions: form.permissions.toString(),
          hoist: form.hoist,
          mentionable: form.mentionable,
        });
        toast({ title: "Role updated" });
      } else {
        await createServerRole(detail.server.id, name, {
          color: form.color || undefined,
          icon_url: form.icon_url || undefined,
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
      closeEditor();
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't delete role", description: error.message, variant: "destructive" });
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const editorTabs: Array<{ id: EditorTab; label: string; icon: typeof Palette }> = [
    { id: "display", label: "Display", icon: Palette },
    { id: "permissions", label: "Permissions", icon: ShieldCheck },
    { id: "members", label: "Members", icon: Users },
  ];

  const editor = form ? (
    <div className="space-y-5 pb-20">
      <div className="flex items-center justify-between gap-3">
        {isMobile && (
          <Button variant="ghost" size="sm" onClick={closeEditor}>
            <ChevronLeft className="h-4 w-4 mr-1" /> Roles
          </Button>
        )}
        <div className="min-w-0">
          <h3 className="text-base font-semibold truncate">
            {isEditingEveryone ? "@everyone" : form.id ? form.name || "Role" : "New Role"}
          </h3>
          {isEditingEveryone && (
            <p className="text-[11px] text-muted-foreground">Base permissions for every member. Name, color, and position are fixed.</p>
          )}
        </div>
      </div>

      <div className="flex gap-1 border-b border-border">
        {editorTabs.map((t) => {
          const Icon = t.icon;
          const disabled = isEditingEveryone && t.id !== "permissions" && t.id !== "members";
          return (
            <button
              key={t.id}
              type="button"
              disabled={disabled}
              onClick={() => setTab(t.id)}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors",
                tab === t.id
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
                disabled && "opacity-40 cursor-not-allowed hover:text-muted-foreground",
              )}
            >
              <Icon className="h-4 w-4" />
              {t.label}
              {t.id === "members" && form.id && !isEditingEveryone && (
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {memberCount(detail, form.id)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === "display" && !isEditingEveryone && (
        <>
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
          <div className="flex items-center gap-4 rounded-xl border border-white/10 bg-white/[0.02] p-3 row-hover">
            <RoleIconPreview iconUrl={form.icon_url} color={form.color} />
            <div className="flex-1 min-w-0">
              <Label className="text-sm font-medium">Role Icon</Label>
              <p className="text-xs text-muted-foreground">
                Shown next to this role in the member list and role mentions.
              </p>
            </div>
            <input
              ref={iconInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => void handleIconPick(e.target.files?.[0])}
            />
            {form.icon_url && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!canManage || iconUploading}
                onClick={() => update({ icon_url: null })}
              >
                <Trash2 className="h-3.5 w-3.5 mr-1" /> Remove
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!canManage || iconUploading}
              onClick={() => iconInputRef.current?.click()}
            >
              {iconUploading ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <ImagePlus className="h-3.5 w-3.5 mr-1" />}
              {form.icon_url ? "Change" : "Upload"}
            </Button>
          </div>
          <div className="space-y-2.5">
            <label className={cn("flex items-start gap-2.5 text-sm", canManage ? "cursor-pointer" : "opacity-60")}>
              <Checkbox checked={form.hoist} disabled={!canManage} onCheckedChange={(v) => update({ hoist: !!v })} className="mt-0.5" />
              <span>
                <span className="font-medium">Display role members separately in member list</span>
                <span className="block text-xs text-muted-foreground">Groups members under this role in the member rail, ordered by role priority.</span>
              </span>
            </label>
            <label className={cn("flex items-start gap-2.5 text-sm", canManage ? "cursor-pointer" : "opacity-60")}>
              <Checkbox checked={form.mentionable} disabled={!canManage} onCheckedChange={(v) => update({ mentionable: !!v })} className="mt-0.5" />
              <span>
                <span className="font-medium">Mentionable</span>
                <span className="block text-xs text-muted-foreground">Anyone can @mention this role in chat.</span>
              </span>
            </label>
          </div>
        </>
      )}

      {tab === "permissions" && (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-muted-foreground">Presets:</span>
            {PERMISSION_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                type="button"
                size="sm"
                variant="secondary"
                disabled={!canManage}
                onClick={() => update({ permissions: preset.bits })}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <PermissionMatrix
            bits={form.permissions}
            disabled={!canManage}
            onChange={(p) => update({ permissions: p })}
          />
        </>
      )}

      {tab === "members" && form.id && !isEditingEveryone && selectedRole && (
        <RoleMembersEditor
          detail={detail}
          role={selectedRole}
          canManage={canManage}
          onChanged={onChanged}
        />
      )}
      {tab === "members" && isEditingEveryone && (
        <p className="text-sm text-muted-foreground">
          Every member has @everyone — membership is all server members, so there&apos;s no member list to manage here.
        </p>
      )}

      {canManage && dirty && (
        <div className="sticky bottom-0 z-10 -mx-1 px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/40 backdrop-blur flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-amber-600 dark:text-amber-400">
            Careful — you have unsaved changes
          </p>
          <div className="flex gap-2 flex-shrink-0">
            <Button variant="outline" size="sm" onClick={closeEditor} disabled={saving}>
              Reset
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving || (!isEditingEveryone && !form.name.trim())}>
              {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              {isEditingEveryone ? "Save Permissions" : form.id ? "Save Changes" : "Create Role"}
            </Button>
          </div>
        </div>
      )}

      {canManage && form.id && !isEditingEveryone && (
        <div className="pt-2 border-t border-border">
          <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-4 w-4 mr-1" /> Delete Role
          </Button>
        </div>
      )}
    </div>
  ) : (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Roles</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Roles group permissions and decorate members. Higher roles win.
          </p>
        </div>
        {canManage && (
          <Button size="sm" onClick={startCreate}>
            <Plus className="h-4 w-4 mr-1" /> Create Role
          </Button>
        )}
      </div>

      <div className="rounded-xl border border-dashed border-border p-5 space-y-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <ArrowUpDown className="h-4 w-4 text-muted-foreground" /> How priority works
        </p>
        <p className="text-sm text-muted-foreground">
          Drag roles in the list — the top role is highest priority. It decides whose color and
          grouping a member shows in the member list, and breaks ties when roles conflict.
          @everyone always stays at the bottom.
        </p>
        <p className="text-sm text-muted-foreground">Select a role to edit it, or create a new one.</p>
      </div>
    </div>
  );

  const listPane = (
    <div className="space-y-0.5">
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={roleQuery}
          onChange={(e) => setRoleQuery(e.target.value)}
          placeholder="Search roles"
          className="h-9 border-transparent bg-muted/70 pl-9"
          aria-label="Search roles"
        />
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={filteredRoles.map((r) => r.id)} strategy={verticalListSortingStrategy}>
          {filteredRoles.map((role) => (
            <SortableRoleRow
              key={role.id}
              role={role}
              count={memberCount(detail, role.id)}
              selected={selectedId === role.id}
              canManage={canManage}
              onSelect={() => canManage && openRole(role)}
            />
          ))}
        </SortableContext>
      </DndContext>
      {filteredRoles.length === 0 && customRoles.length > 0 && (
        <p className="text-sm text-muted-foreground px-3 py-4 text-center">
          No roles match “{roleQuery.trim()}”
        </p>
      )}
      {customRoles.length === 0 && (
        <p className="text-sm text-muted-foreground px-3 py-4 text-center">No custom roles yet.</p>
      )}
      {canManage && customRoles.length > 1 && (
        <p className="px-3 pt-1.5 text-[11px] text-muted-foreground flex items-center gap-1.5">
          <GripVertical className="h-3 w-3" /> Drag to reorder priority — top is highest.
          {reorderSaving && <Loader2 className="h-3 w-3 animate-spin" />}
        </p>
      )}
      {everyoneRole && (
        <div className={cn("mt-1 pt-1 border-t border-border", selectedId === everyoneRole.id && "")}>
          <button
            type="button"
            onClick={openEveryone}
            className={cn(
              "w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors",
              selectedId === everyoneRole.id ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/50",
            )}
          >
            <span
              className="h-4 w-4 rounded-full flex-shrink-0 border border-black/10"
              style={{ backgroundColor: everyoneRole.color || "#99aab5" }}
            />
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-medium truncate">
                {everyoneRole.name}
                <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">@everyone</span>
              </span>
              <span className="block text-[11px] text-muted-foreground">Base permissions · always lowest priority</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div>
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
            {!form && (
              <p className="text-xs text-muted-foreground px-1">
                Tip: drag the handle on a role to change its priority. The top role wins.
              </p>
            )}
          </div>
        )
      ) : (
        <div className="flex gap-6 items-start">
          <div className="w-64 flex-shrink-0 space-y-4 sticky top-8">
            <div>
              <h2 className="text-lg font-semibold">Roles</h2>
              <p className="text-sm text-muted-foreground mt-0.5">
                {customRoles.length} role{customRoles.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-lg border border-border p-2">{listPane}</div>
            {canManage && !form && (
              <Button variant="outline" size="sm" className="w-full" onClick={startCreate}>
                <Plus className="h-4 w-4 mr-1" /> Create Role
              </Button>
            )}
          </div>
          <div className="flex-1 min-w-0">{editor}</div>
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
