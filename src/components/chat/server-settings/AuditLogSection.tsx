import { useCallback, useEffect, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { toast } from "@/hooks/use-toast";
import { Loader2, ScrollText, Plus, Minus, Pencil, Trash2, UserPlus, LogIn, Crown, ShieldCheck, SmilePlus, Link2, FolderPlus, FolderMinus } from "lucide-react";
import { cn } from "@/lib/utils";
import { listServerAuditLog, type ServerAuditEntry } from "@/lib/chat/servers";

interface AuditLogSectionProps {
  serverId: string;
}

const ACTION_META: Record<string, { label: string; icon: typeof Plus; color: string }> = {
  "server.create": { label: "created the server", icon: Plus, color: "text-emerald-500" },
  "server.update": { label: "updated server settings", icon: Pencil, color: "text-sky-500" },
  "channel.create": { label: "created a channel", icon: Plus, color: "text-emerald-500" },
  "channel.update": { label: "updated a channel", icon: Pencil, color: "text-sky-500" },
  "channel.delete": { label: "deleted a channel", icon: Trash2, color: "text-red-500" },
  "channel.permission_update": { label: "updated channel permissions", icon: ShieldCheck, color: "text-amber-500" },
  "category.create": { label: "created a category", icon: FolderPlus, color: "text-emerald-500" },
  "category.update": { label: "updated a category", icon: Pencil, color: "text-sky-500" },
  "category.delete": { label: "deleted a category", icon: FolderMinus, color: "text-red-500" },
  "invite.create": { label: "created an invite", icon: Link2, color: "text-sky-500" },
  "invite.delete": { label: "revoked an invite", icon: Minus, color: "text-amber-500" },
  "member.join": { label: "joined the server", icon: UserPlus, color: "text-emerald-500" },
  "member.leave": { label: "left the server", icon: LogIn, color: "text-muted-foreground" },
  "member.kick": { label: "removed a member", icon: UserPlus, color: "text-red-500" },
  "member.roles_update": { label: "updated member roles", icon: ShieldCheck, color: "text-amber-500" },
  "member.nickname_update": { label: "changed a nickname", icon: Pencil, color: "text-sky-500" },
  "role.create": { label: "created a role", icon: Plus, color: "text-emerald-500" },
  "role.update": { label: "updated a role", icon: Pencil, color: "text-sky-500" },
  "role.delete": { label: "deleted a role", icon: Trash2, color: "text-red-500" },
  "ownership.transfer": { label: "transferred ownership", icon: Crown, color: "text-amber-500" },
  "emoji.create": { label: "added an emoji", icon: SmilePlus, color: "text-emerald-500" },
  "emoji.delete": { label: "deleted an emoji", icon: Trash2, color: "text-red-500" },
};

function describeTarget(entry: ServerAuditEntry): string {
  const d = entry.details || {};
  if (typeof d.name === "string" && d.name) {
    if (entry.target_type === "channel") return `#${d.name}`;
    if (entry.target_type === "category") return `"${d.name}"`;
    if (entry.target_type === "role") return `@${d.name}`;
    if (entry.target_type === "emoji") return `:${d.name}:`;
    return d.name;
  }
  if (entry.target_type === "invite" && typeof d.code === "string") return `invite ${d.code}`;
  return "";
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function AuditLogSection({ serverId }: AuditLogSectionProps) {
  const [entries, setEntries] = useState<ServerAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setEntries(await listServerAuditLog(serverId, 100));
    } catch (e: any) {
      setError(e?.message || "Couldn't load audit log");
    } finally {
      setLoading(false);
    }
  }, [serverId]);

  useEffect(() => { void refresh(); }, [refresh]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <ScrollText className="h-5 w-5" /> Audit Log
        </h2>
        <p className="text-sm text-muted-foreground mt-0.5">
          Recent administrative actions in this server.
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <p className="text-sm text-destructive py-6 text-center">{error}</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center border border-dashed border-border rounded-lg">
          No actions recorded yet.
        </p>
      ) : (
        <ScrollArea className="h-[28rem] rounded-lg border border-border">
          <div className="divide-y divide-border">
            {entries.map((entry) => {
              const meta = ACTION_META[entry.action] || { label: entry.action, icon: Pencil, color: "text-muted-foreground" };
              const Icon = meta.icon;
              const actorName = entry.actor_display_name || entry.actor_username || "Unknown";
              const target = describeTarget(entry);
              return (
                <div key={entry.id} className="flex items-start gap-3 px-4 py-2.5 hover:bg-accent/30 transition-colors">
                  <Avatar className="h-8 w-8 flex-shrink-0 mt-0.5">
                    <AvatarImage src={entry.actor_avatar_url || undefined} />
                    <AvatarFallback className="text-[10px]">
                      {actorName[0]?.toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm leading-snug">
                      <span className="font-medium">{actorName}</span>{" "}
                      <span className="text-muted-foreground">{meta.label}</span>{" "}
                      {target && <span className="font-medium">{target}</span>}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      {timeAgo(entry.created_at)}
                      {entry.actor_username && entry.actor_display_name && ` · @${entry.actor_username}`}
                    </p>
                  </div>
                  <Icon className={cn("h-4 w-4 flex-shrink-0 mt-1", meta.color)} />
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
