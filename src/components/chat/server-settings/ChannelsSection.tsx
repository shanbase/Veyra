import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Hash, Lock, FolderPlus, Plus, X, Loader2, GripVertical, ChevronDown, ChevronRight, MoreHorizontal, Pencil, ShieldCheck, Trash2, Search, Megaphone, Timer, Volume2 } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  createChannel, createCategory, updateCategory, deleteCategory, reorderServerLayout, updateChannel, deleteChannel, VOICE_USER_LIMIT_OPTIONS,
  type ServerChannel, type ServerCategory, type ServerDetail,
} from "@/lib/chat/servers";
import { ChannelPermissionsDialog } from "@/components/chat/dialogs/ChannelPermissionsDialog";
import { permBits, PERMISSIONS, hasPerm } from "@/lib/chat/permissions";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

interface ChannelsSectionProps {
  serverId: string;
  channels: ServerChannel[];
  categories: ServerCategory[];
  canManage: boolean;
  detail?: ServerDetail;
  onChanged: () => void;
}

interface LayoutGroup {
  categoryId: string | null;
  channelIds: string[];
}

const UNCATEGORIZED_KEY = "__uncategorized__";

function buildLayout(categories: ServerCategory[], channels: ServerChannel[]): LayoutGroup[] {
  const sortedCats = [...categories].sort((a, b) => a.position - b.position);
  const groups: LayoutGroup[] = sortedCats.map((cat) => ({
    categoryId: cat.id,
    channelIds: channels
      .filter((c) => c.category_id === cat.id)
      .sort((a, b) => a.position - b.position)
      .map((c) => c.id),
  }));
  groups.push({
    categoryId: null,
    channelIds: channels
      .filter((c) => !c.category_id)
      .sort((a, b) => a.position - b.position)
      .map((c) => c.id),
  });
  return groups;
}

function channelById(channels: ServerChannel[], id: string): ServerChannel | undefined {
  return channels.find((c) => c.id === id);
}

function SortableChannelRow({
  channel,
  canManage,
  canManageRoles,
  onPermissions,
  onToggleAnnouncement,
  onDelete,
}: {
  channel: ServerChannel;
  canManage: boolean;
  canManageRoles?: boolean;
  onPermissions?: (channel: ServerChannel) => void;
  onToggleAnnouncement?: (channel: ServerChannel) => void;
  onDelete?: (channel: ServerChannel) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: channel.id,
    disabled: !canManage,
  });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : undefined,
    opacity: isDragging ? 0.85 : undefined,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-muted-foreground",
        isDragging && "bg-sidebar-accent shadow-lg",
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={!canManage}
        aria-label={canManage ? `Drag ${channel.name} to reorder or move between categories` : channel.name}
        title={canManage ? "Drag to reorder, or drop onto a category" : undefined}
        className={cn(
          "h-7 w-5 flex items-center justify-center flex-shrink-0 touch-none",
          canManage ? "cursor-grab active:cursor-grabbing hover:text-foreground" : "opacity-40 cursor-not-allowed",
        )}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      {channel.is_announcement ? (
        <Megaphone className="h-4 w-4 flex-shrink-0 opacity-70" />
      ) : channel.is_private ? (
        <Lock className="h-4 w-4 flex-shrink-0 opacity-70" />
      ) : (
        <Hash className="h-4 w-4 flex-shrink-0 opacity-70" />
      )}
      <span className="truncate">{channel.name}</span>
      {(channel.rate_limit_per_user || 0) > 0 && (
        <span className="inline-flex items-center gap-1 text-xs opacity-70 flex-shrink-0">
          <Timer className="h-3.5 w-3.5" /> {channel.rate_limit_per_user}s
        </span>
      )}
      {channel.topic && <span className="truncate text-xs opacity-70 hidden sm:inline">— {channel.topic}</span>}
      {canManage && (
        <span className="ml-auto flex-shrink-0">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="h-6 w-6 flex items-center justify-center rounded hover:bg-sidebar-accent"
                aria-label={`Channel options for ${channel.name}`}
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {canManageRoles && onPermissions && (
                <DropdownMenuItem onClick={() => onPermissions(channel)}>
                  <ShieldCheck className="h-4 w-4 mr-2" /> Permissions
                </DropdownMenuItem>
              )}
              {onToggleAnnouncement && (
                <DropdownMenuItem onClick={() => onToggleAnnouncement(channel)}>
                  <Megaphone className="h-4 w-4 mr-2" />
                  {channel.is_announcement ? "Convert to Text Channel" : "Convert to Announcement Channel"}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-destructive" onClick={() => onDelete?.(channel)}>
                <Trash2 className="h-4 w-4 mr-2" /> Delete Channel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      )}
    </div>
  );
}

function DroppableGroup({
  groupKey,
  isActive,
  children,
}: {
  groupKey: string;
  isActive: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: groupKey, disabled: !isActive });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "rounded-md transition-colors",
        isOver && isActive && "bg-primary/10 ring-1 ring-primary/40",
      )}
    >
      {children}
    </div>
  );
}

export function ChannelsSection({ serverId, channels, categories, canManage, detail, onChanged }: ChannelsSectionProps) {
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [channelName, setChannelName] = useState("");
  const [channelCategory, setChannelCategory] = useState<string>("none");
  const [channelKind, setChannelKind] = useState<"text" | "voice">("text");
  const [channelUserLimit, setChannelUserLimit] = useState("0");
  const [categoryName, setCategoryName] = useState("");
  const [busy, setBusy] = useState(false);
  const [layout, setLayout] = useState<LayoutGroup[] | null>(null);
  const [activeChannel, setActiveChannel] = useState<ServerChannel | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [renamingCategory, setRenamingCategory] = useState<ServerCategory | null>(null);
  const [renameCategoryValue, setRenameCategoryValue] = useState("");
  const [deletingCategory, setDeletingCategory] = useState<ServerCategory | null>(null);
  const [deletingCategoryBusy, setDeletingCategoryBusy] = useState(false);
  const [permsCategory, setPermsCategory] = useState<ServerCategory | null>(null);
  const [permsChannel, setPermsChannel] = useState<ServerChannel | null>(null);
  const [channelQuery, setChannelQuery] = useState("");

  const canManageRoles = !!detail && (detail.is_owner || hasPerm(permBits(detail.my_permissions), PERMISSIONS.MANAGE_ROLES));

  const handleToggleAnnouncement = async (channel: ServerChannel) => {
    try {
      await updateChannel(channel.id, { is_announcement: !channel.is_announcement });
      toast({ title: channel.is_announcement ? "Channel is now a text channel" : "Channel is now an announcement channel" });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't update channel type", description: error.message, variant: "destructive" });
    }
  };

  const handleDeleteChannel = async (channel: ServerChannel) => {
    try {
      await deleteChannel(channel.id);
      toast({ title: `Deleted #${channel.name}` });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't delete channel", description: error.message, variant: "destructive" });
    }
  };

  const derived = useMemo(() => buildLayout(categories, channels), [categories, channels]);
  const groups = layout ?? derived;
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const persistLayout = async (next: LayoutGroup[]) => {
    const categorized = next.filter((g) => g.categoryId !== null);
    const uncat = next.find((g) => g.categoryId === null);
    setSaving(true);
    try {
      await reorderServerLayout(serverId, {
        categories: categorized.map((g) => ({ id: g.categoryId, channels: g.channelIds })),
        uncategorized: uncat?.channelIds ?? [],
      });
      setLayout(null);
      onChanged();
    } catch (error: any) {
      setLayout(null);
      toast({ title: "Couldn't save layout", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    const ch = channelById(channels, String(event.active.id));
    if (ch) setActiveChannel(ch);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveChannel(null);
    const { active, over } = event;
    if (!over || !canManage || saving) return;
    const activeId = String(active.id);
    const overId = String(over.id);
    if (activeId === overId) return;

    const current = groups.map((g) => ({ ...g, channelIds: [...g.channelIds] }));
    const findGroup = (channelId: string) => current.findIndex((g) => g.channelIds.includes(channelId));
    const srcIdx = findGroup(activeId);
    if (srcIdx < 0) return;

    const dropGroupIdx = current.findIndex(
      (g) => (g.categoryId ?? UNCATEGORIZED_KEY) === overId,
    );
    if (dropGroupIdx >= 0 && overId !== activeId) {
      const [moved] = current[srcIdx].channelIds.splice(current[srcIdx].channelIds.indexOf(activeId), 1);
      current[dropGroupIdx].channelIds.push(moved);
      setLayout(current);
      void persistLayout(current);
      return;
    }

    const dstIdx = findGroup(overId);
    if (dstIdx < 0) return;
    if (srcIdx === dstIdx) {
      const ids = current[srcIdx].channelIds;
      const oldIndex = ids.indexOf(activeId);
      const newIndex = ids.indexOf(overId);
      if (oldIndex < 0 || newIndex < 0) return;
      current[srcIdx].channelIds = arrayMove(ids, oldIndex, newIndex);
    } else {
      const [moved] = current[srcIdx].channelIds.splice(current[srcIdx].channelIds.indexOf(activeId), 1);
      const insertAt = current[dstIdx].channelIds.indexOf(overId);
      current[dstIdx].channelIds.splice(insertAt, 0, moved);
    }
    setLayout(current);
    void persistLayout(current);
  };

  const handleCreateChannel = async () => {
    const name = channelName.trim().toLowerCase().replace(/\s+/g, "-");
    if (!name || busy) return;
    setBusy(true);
    try {
      await createChannel(serverId, name, {
        category_id: channelCategory === "none" ? null : channelCategory,
        kind: channelKind === "voice" ? "voice" : "channel",
        user_limit: channelKind === "voice" ? Number(channelUserLimit || 0) : 0,
      });
      setChannelName("");
      setChannelKind("text");
      setChannelUserLimit("0");
      setCreatingChannel(false);
      toast({ title: `Channel #${name} created` });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't create channel", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCategory = async () => {
    const name = categoryName.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      await createCategory(serverId, name);
      setCategoryName("");
      setCreatingCategory(false);
      toast({ title: `Category "${name}" created` });
      onChanged();
    } catch (error: any) {
      toast({ title: "Couldn't create category", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const renderGroup = (group: LayoutGroup, isUncategorized: boolean) => {
    const catId = group.categoryId;
    const cat = catId ? categoryById.get(catId) : null;
    const isCollapsed = catId ? !!collapsed[catId] : false;
    const groupKey = catId ?? UNCATEGORIZED_KEY;
    const query = channelQuery.trim().toLowerCase();
    const visibleIds = query
      ? group.channelIds.filter((id) => channelById(channels, id)?.name.toLowerCase().includes(query))
      : group.channelIds;
    if (query && visibleIds.length === 0) return null;

    return (
      <div key={groupKey} className={cn(!isUncategorized && "pt-1")}>
        <DroppableGroup groupKey={groupKey} isActive={canManage}>
          <div className="flex items-center gap-1 px-2 py-1">
            {catId ? (
              <button
                type="button"
                className="flex items-center gap-1 flex-1 min-w-0 text-left"
                onClick={() => setCollapsed((prev) => ({ ...prev, [catId]: !prev[catId] }))}
              >
                {isCollapsed ? <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />}
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground truncate">
                  {cat?.name ?? "Category"}
                </span>
              </button>
            ) : (
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Uncategorized
              </p>
            )}
            <span className="text-[10px] tabular-nums text-muted-foreground/70">{group.channelIds.length}</span>
            {cat && canManage && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="ml-auto h-6 w-6 flex items-center justify-center rounded hover:bg-sidebar-accent text-muted-foreground hover:text-foreground flex-shrink-0"
                    aria-label={`Category options for ${cat.name}`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onClick={() => { setRenamingCategory(cat); setRenameCategoryValue(cat.name); }}>
                    <Pencil className="h-4 w-4 mr-2" /> Edit Category
                  </DropdownMenuItem>
                  {canManageRoles && detail && (
                    <DropdownMenuItem onClick={() => setPermsCategory(cat)}>
                      <ShieldCheck className="h-4 w-4 mr-2" /> Permissions
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive" onClick={() => setDeletingCategory(cat)}>
                    <Trash2 className="h-4 w-4 mr-2" /> Delete Category
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          {!isCollapsed && (
            <div className="px-1 pb-1">
              <SortableContext items={visibleIds} strategy={verticalListSortingStrategy}>
                {visibleIds.map((id) => {
                  const ch = channelById(channels, id);
                  return ch ? (
                    <SortableChannelRow
                      key={id}
                      channel={ch}
                      canManage={canManage}
                      canManageRoles={canManageRoles}
                      onPermissions={setPermsChannel}
                      onToggleAnnouncement={(c) => void handleToggleAnnouncement(c)}
                      onDelete={(c) => void handleDeleteChannel(c)}
                    />
                  ) : null;
                })}
              </SortableContext>
              {visibleIds.length === 0 && (
                <p className="px-3 py-1.5 text-xs text-muted-foreground/70 italic">
                  {isUncategorized ? "—" : "No channels — drag one here"}
                </p>
              )}
            </div>
          )}
        </DroppableGroup>
      </div>
    );
  };

  const categorizedGroups = groups.filter((g) => g.categoryId !== null);
  const uncatGroup = groups.find((g) => g.categoryId === null);

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Channels</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Organize conversations into categories and channels.
            {canManage && " Drag channels to reorder them, or drop onto a category to move them."}
            {saving && <Loader2 className="ml-1 inline h-3 w-3 animate-spin" />}
          </p>
        </div>
        {canManage && (
          <div className="flex gap-2 flex-shrink-0">
            <Button variant="outline" size="sm" onClick={() => { setCreatingCategory(true); setCreatingChannel(false); }}>
              <FolderPlus className="h-4 w-4 mr-1" /> Category
            </Button>
            <Button size="sm" onClick={() => { setCreatingChannel(true); setCreatingCategory(false); }}>
              <Plus className="h-4 w-4 mr-1" /> Channel
            </Button>
          </div>
        )}
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={channelQuery}
          onChange={(e) => setChannelQuery(e.target.value)}
          placeholder="Search channels"
          className="h-9 bg-muted/70 border-transparent pl-9"
          aria-label="Search channels"
        />
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        <div className="rounded-xl border border-white/10 bg-white/[0.02] divide-y divide-white/20 overflow-hidden p-1.5">
          {categorizedGroups.map((g) => renderGroup(g, false))}
          {uncatGroup && uncatGroup.channelIds.length > 0 && renderGroup(uncatGroup, true)}
          {channels.length === 0 && (
            <p className="px-3 py-6 text-sm text-muted-foreground text-center">No channels yet.</p>
          )}
          {channelQuery.trim() &&
            channels.length > 0 &&
            !channels.some((c) => c.name.toLowerCase().includes(channelQuery.trim().toLowerCase())) && (
              <p className="px-3 py-6 text-sm text-muted-foreground text-center">
                No channels match “{channelQuery.trim()}”
              </p>
            )}
        </div>
        <DragOverlay>
          {activeChannel ? (
            <div className="flex items-center gap-1.5 rounded-md bg-sidebar-accent shadow-xl px-2.5 py-1.5 text-sm cursor-grabbing">
              <GripVertical className="h-3.5 w-3.5 text-muted-foreground" />
              <Hash className="h-4 w-4 opacity-70" />
              <span className="truncate">{activeChannel.name}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {canManage && creatingChannel && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
          <p className="text-sm font-medium">Create Channel</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {channelKind === "voice" ? (
              <Volume2 className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            ) : (
              <Hash className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            )}
            <Input
              autoFocus
              value={channelName}
              placeholder="channel-name"
              onChange={(e) => setChannelName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreateChannel();
                if (e.key === "Escape") setCreatingChannel(false);
              }}
              className="h-9 text-sm min-w-[120px] flex-1"
            />
            <Select value={channelKind} onValueChange={(v) => setChannelKind(v as "text" | "voice")}>
              <SelectTrigger className="h-9 w-28 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="text">Text</SelectItem>
                <SelectItem value="voice">Voice</SelectItem>
              </SelectContent>
            </Select>
            {channelKind === "voice" && (
              <Select value={channelUserLimit} onValueChange={setChannelUserLimit}>
                <SelectTrigger className="h-9 w-28 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {VOICE_USER_LIMIT_OPTIONS.map(([value, label]) => (
                    <SelectItem key={value} value={String(value)}>{label === "Unlimited" ? "Unlimited" : `${label} max`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={channelCategory} onValueChange={setChannelCategory}>
              <SelectTrigger className="h-9 w-36 text-xs"><SelectValue placeholder="Category" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No category</SelectItem>
                {[...categories].sort((a, b) => a.position - b.position).map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setCreatingChannel(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCreatingChannel(false)}>Cancel</Button>
            <Button size="sm" onClick={handleCreateChannel} disabled={busy || !channelName.trim()}>
              {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Create
            </Button>
          </div>
        </div>
      )}

      {canManage && creatingCategory && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
          <p className="text-sm font-medium">Create Category</p>
          <div className="flex items-center gap-1.5">
            <Input
              autoFocus
              value={categoryName}
              placeholder="Category name"
              onChange={(e) => setCategoryName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreateCategory();
                if (e.key === "Escape") setCreatingCategory(false);
              }}
              className="h-9 text-sm"
            />
            <Button size="icon" variant="ghost" className="h-9 w-9" onClick={() => setCreatingCategory(false)}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setCreatingCategory(false)}>Cancel</Button>
            <Button size="sm" onClick={handleCreateCategory} disabled={busy || !categoryName.trim()}>
              {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />} Create
            </Button>
          </div>
        </div>
      )}

      <Dialog open={!!renamingCategory} onOpenChange={(open) => !open && setRenamingCategory(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Edit Category</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <label htmlFor="channel-category-name" className="text-sm font-medium">Name</label>
              <Input
                id="channel-category-name"
                value={renameCategoryValue}
                maxLength={100}
                onChange={(e) => setRenameCategoryValue(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === "Enter" && renamingCategory) {
                    const name = renameCategoryValue.trim();
                    if (name && name !== renamingCategory.name) {
                      try {
                        await updateCategory(renamingCategory.id, { name });
                        setRenamingCategory(null);
                        onChanged();
                      } catch (err: any) {
                        toast({ title: "Couldn't rename category", description: err.message, variant: "destructive" });
                      }
                    } else {
                      setRenamingCategory(null);
                    }
                  }
                }}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenamingCategory(null)}>Cancel</Button>
            <Button
              onClick={async () => {
                if (!renamingCategory) return;
                const name = renameCategoryValue.trim();
                if (!name) return;
                try {
                  await updateCategory(renamingCategory.id, { name });
                  setRenamingCategory(null);
                  onChanged();
                } catch (err: any) {
                  toast({ title: "Couldn't rename category", description: err.message, variant: "destructive" });
                }
              }}
              disabled={!renameCategoryValue.trim()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deletingCategory} onOpenChange={(open) => !open && setDeletingCategory(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{deletingCategory?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              Channels in this category become uncategorized. They are not deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingCategoryBusy}
              onClick={async () => {
                if (!deletingCategory) return;
                setDeletingCategoryBusy(true);
                try {
                  await deleteCategory(deletingCategory.id);
                  setDeletingCategory(null);
                  setLayout(null);
                  onChanged();
                } catch (err: any) {
                  toast({ title: "Couldn't delete category", description: err.message, variant: "destructive" });
                } finally {
                  setDeletingCategoryBusy(false);
                }
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletingCategoryBusy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Delete Category
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {permsCategory && detail && (
        <ChannelPermissionsDialog
          open={!!permsCategory}
          onOpenChange={(open) => !open && setPermsCategory(null)}
          scope={{ kind: "category", category: permsCategory }}
          detail={detail}
          onChanged={onChanged}
        />
      )}
      {permsChannel && detail && (
        <ChannelPermissionsDialog
          open={!!permsChannel}
          onOpenChange={(open) => !open && setPermsChannel(null)}
          scope={{ kind: "channel", channel: permsChannel }}
          detail={detail}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}
