import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, Settings2, Link2, Users, ShieldCheck, Hash, AlertTriangle, Smile, ScrollText, Sticker as StickerNavIcon, Search,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/hooks/useAuth";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { useServerBundle } from "@/hooks/useServerBundle";
import { loadServerBundle } from "@/lib/chat/serverCache";
import {
  type ServerDetail,
} from "@/lib/chat/servers";
import { hasPerm, permBits, PERMISSIONS } from "@/lib/chat/permissions";
import { OverviewSection } from "@/components/chat/server-settings/OverviewSection";
import { InvitesSection } from "@/components/chat/server-settings/InvitesSection";
import { MembersSection } from "@/components/chat/server-settings/MembersSection";
import { RolesSection } from "@/components/chat/server-settings/RolesSection";
import { ChannelsSection } from "@/components/chat/server-settings/ChannelsSection";
import { DangerZoneSection } from "@/components/chat/server-settings/DangerZoneSection";
import { EmojiSection } from "@/components/chat/server-settings/EmojiSection";
import { StickerSection } from "@/components/chat/server-settings/StickerSection";
import { AuditLogSection } from "@/components/chat/server-settings/AuditLogSection";

type SectionId = "overview" | "invites" | "members" | "roles" | "emoji" | "stickers" | "audit" | "channels" | "danger";

const SECTIONS: { id: SectionId; label: string; icon: typeof Settings2; desc: string; group: string; danger?: boolean }[] = [
  { id: "overview", label: "Overview", icon: Settings2, desc: "Server name, icon and banner", group: "" },
  { id: "invites", label: "Invites", icon: Link2, desc: "Create and manage invite links", group: "People" },
  { id: "members", label: "Members", icon: Users, desc: "Member list, nicknames and roles", group: "People" },
  { id: "roles", label: "Roles", icon: ShieldCheck, desc: "Roles and permissions", group: "People" },
  { id: "emoji", label: "Emoji", icon: Smile, desc: "Custom server emoji", group: "Expression" },
  { id: "stickers", label: "Stickers", icon: StickerNavIcon, desc: "Custom server stickers", group: "Expression" },
  { id: "audit", label: "Audit Log", icon: ScrollText, desc: "Server activity history", group: "Moderation" },
  { id: "channels", label: "Channels", icon: Hash, desc: "Channels and categories", group: "People" },
  { id: "danger", label: "Danger Zone", icon: AlertTriangle, desc: "Delete or leave this server", group: "", danger: true },
];

export default function ServerSettings() {
  const { serverId } = useParams<{ serverId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const { user } = useAuth();
  // SWR bundle (shared with the sidebar): cached paint, background refresh.
  const { bundle, loading: bundleLoading } = useServerBundle(serverId!);
  const detail = bundle?.detail ?? null;
  const channels = useMemo(() => bundle?.channels ?? [], [bundle]);
  const categories = useMemo(() => bundle?.categories ?? [], [bundle]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [navQuery, setNavQuery] = useState("");
  // Mobile drill-down: null = section list, otherwise the open section.
  const [mobileSection, setMobileSection] = useState<SectionId | null>(null);
  const signedIconUrl = useSignedChatUrl(detail?.server.icon_url);

  const refresh = async () => {
    if (!serverId) return;
    await loadServerBundle(serverId, true);
  };

  useEffect(() => {
    if (!serverId) return;
    setLoading(bundleLoading);
    if (!bundleLoading && !bundle) setError("Couldn't load server");
    if (bundle) {
      setLoading(false);
      setError(null);
    }
  }, [serverId, bundle, bundleLoading]);

  const myBits = permBits(detail?.my_permissions);
  const isOwner = !!detail?.is_owner;
  const canManageServer = isOwner || hasPerm(myBits, PERMISSIONS.MANAGE_GUILD);
  const canInvite = isOwner || hasPerm(myBits, PERMISSIONS.CREATE_INSTANT_INVITE);
  const canManageChannels = isOwner || hasPerm(myBits, PERMISSIONS.MANAGE_CHANNELS);
  const canManageRoles = isOwner || hasPerm(myBits, PERMISSIONS.MANAGE_ROLES);
  const canKick = isOwner || hasPerm(myBits, PERMISSIONS.KICK_MEMBERS);
  const canBan = isOwner || hasPerm(myBits, PERMISSIONS.BAN_MEMBERS);
  const canTimeout = isOwner || hasPerm(myBits, PERMISSIONS.MODERATE_MEMBERS);
  const canManageNicknames = isOwner || hasPerm(myBits, PERMISSIONS.MANAGE_NICKNAMES);
  const canManageExpressions = isOwner || hasPerm(myBits, PERMISSIONS.MANAGE_GUILD_EXPRESSIONS);
  const canViewAudit = isOwner || hasPerm(myBits, PERMISSIONS.VIEW_AUDIT_LOG) || canManageServer;

  const visibleSections = useMemo(
    () => SECTIONS.filter((s) => {
      switch (s.id) {
        case "invites": return canInvite || canManageServer;
        case "roles": return canManageRoles || canManageServer;
        case "emoji": return true; // everyone can view server emoji
        case "audit": return canViewAudit;
        case "channels": return canManageChannels || canManageServer;
        case "danger": return true; // everyone can leave; delete is owner-gated inside
        default: return true;
      }
    }),
    [canInvite, canManageServer, canManageRoles, canManageChannels, canViewAudit],
  );

  const dangerSection = visibleSections.find((s) => s.id === "danger");
  const groupedSections = useMemo(() => {
    const q = navQuery.trim().toLowerCase();
    const main = visibleSections.filter((s) => s.id !== "danger" && (
      !q || s.label.toLowerCase().includes(q) || s.desc.toLowerCase().includes(q)
    ));
    const groups: { label: string; items: typeof SECTIONS }[] = [];
    for (const s of main) {
      let g = groups.find((x) => x.label === s.group);
      if (!g) {
        g = { label: s.group, items: [] };
        groups.push(g);
      }
      g.items.push(s);
    }
    return groups;
  }, [visibleSections, navQuery]);

  const urlSection = searchParams.get("section") as SectionId | null;
  const activeSection: SectionId =
    (urlSection && visibleSections.some((s) => s.id === urlSection) ? urlSection : "overview");

  const selectSection = (id: SectionId) => {
    if (isMobile) {
      setMobileSection(id);
    } else {
      setSearchParams({ section: id }, { replace: true });
    }
  };

  const goBackToServer = () => navigate(`/s/${serverId}`);

  if (loading) {
    return (
      <div className="h-[100dvh] bg-background flex">
        <div className="w-60 border-r border-sidebar-border p-4 space-y-3 hidden sm:block">
          <Skeleton className="h-10 w-full" />
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}
        </div>
        <div className="flex-1 p-6 space-y-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }

  if (error || !detail || !serverId) {
    return (
      <div className="h-[100dvh] bg-background flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-muted-foreground">{error || "Server not found."}</p>
        <button
          type="button"
          onClick={() => navigate("/chat")}
          className="text-sm text-primary hover:underline"
        >
          Back to chats
        </button>
      </div>
    );
  }

  const server = detail.server;
  const sectionContent = (section: SectionId) => {
    const common = { detail, onChanged: () => void refresh() };
    switch (section) {
      case "overview":
        return <OverviewSection {...common} canManage={canManageServer} />;
      case "invites":
        return <InvitesSection serverId={serverId} channels={channels} canManage={canInvite || canManageServer} />;
      case "members":
        return (
          <MembersSection
            detail={detail}
            canKick={canKick}
            canBan={canBan}
            canTimeout={canTimeout}
            canManageNicknames={canManageNicknames}
            canManageRoles={canManageRoles}
            isOwner={isOwner}
            currentUserId={user?.id}
            onChanged={() => void refresh()}
          />
        );
      case "roles":
        return <RolesSection detail={detail} canManage={canManageRoles || canManageServer} onChanged={() => void refresh()} />;
      case "emoji":
        return <EmojiSection serverId={serverId} canManage={canManageExpressions || canManageServer} />;
      case "stickers":
        return <StickerSection serverId={serverId} canManage={canManageExpressions || canManageServer} />;
      case "audit":
        return <AuditLogSection serverId={serverId} />;
      case "channels":
        return (
          <ChannelsSection
            serverId={serverId}
            channels={channels}
            categories={categories}
            canManage={canManageChannels || canManageServer}
            detail={detail}
            onChanged={() => void refresh()}
          />
        );
      case "danger":
        return (
          <DangerZoneSection
            detail={detail}
            isOwner={isOwner}
            onDeleted={() => navigate("/chat", { replace: true })}
            onLeft={() => navigate("/chat", { replace: true })}
          />
        );
    }
  };

  const navButton = (s: (typeof SECTIONS)[number], active: boolean) => (
    <button
      key={s.id}
      type="button"
      onClick={() => selectSection(s.id)}
      title={s.desc}
      className={cn(
        "w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 sm:py-1.5 text-left transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
        s.danger && !active && "text-destructive/80 hover:text-destructive",
      )}
    >
      <s.icon className={cn("h-[18px] w-[18px] flex-shrink-0", s.danger && "text-destructive")} />
      <span className="flex-1 min-w-0 text-sm font-medium truncate">{s.label}</span>
    </button>
  );

  // Mobile: section list → drill into section (Discord mobile pattern)
  if (isMobile) {
    if (mobileSection) {
      const meta = SECTIONS.find((s) => s.id === mobileSection)!;
      return (
        <div className="h-[100dvh] bg-background flex flex-col">
          <div className="flex items-center gap-2 px-3 h-14 pt-[env(safe-area-inset-top)] border-b border-border flex-shrink-0">
            <button
              type="button"
              onClick={() => setMobileSection(null)}
              className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-accent"
              aria-label="Back to sections"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="text-base font-semibold truncate">{meta.label}</h1>
          </div>
          <div className="flex-1 overflow-y-auto">
            <div className="p-4 max-w-2xl mx-auto">{sectionContent(mobileSection)}</div>
          </div>
        </div>
      );
    }
    return (
      <div className="h-[100dvh] bg-background flex flex-col">
        <div className="flex items-center gap-3 px-4 h-14 pt-[env(safe-area-inset-top)] border-b border-border flex-shrink-0">
          <button
            type="button"
            onClick={goBackToServer}
            className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-accent"
            aria-label="Back to server"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar className="h-8 w-8 rounded-lg">
              {signedIconUrl && <AvatarImage src={signedIconUrl} />}
              <AvatarFallback className="rounded-lg text-xs font-bold bg-primary/20">
                {server.name.slice(0, 2).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{server.name}</p>
              <p className="text-[11px] text-muted-foreground">Server Settings</p>
            </div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          <div className="p-3 space-y-0.5 max-w-2xl mx-auto">
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={navQuery}
                onChange={(e) => setNavQuery(e.target.value)}
                placeholder="Search sections"
                className="h-9 border-transparent bg-muted/70 pl-9"
                aria-label="Search sections"
              />
            </div>
            {groupedSections.map((group) => (
              <div key={group.label || "top"}>
                {group.label && (
                  <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                    {group.label}
                  </p>
                )}
                {group.items.map((s) => navButton(s, false))}
              </div>
            ))}
            {groupedSections.length === 0 && (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                No sections match “{navQuery.trim()}”
              </p>
            )}
            {dangerSection && (
              <div className="mt-4 border-t border-border pt-2">
                {navButton(dangerSection, false)}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Desktop: Discord-style settings — section nav left, content right
  return (
    <div className="h-[100dvh] bg-background flex">
      <div className="w-60 flex-shrink-0 border-r border-sidebar-border flex flex-col">
        <div className="flex items-center gap-2.5 px-4 h-14 pt-[env(safe-area-inset-top)] border-b border-sidebar-border flex-shrink-0">
          <button
            type="button"
            onClick={goBackToServer}
            className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-accent flex-shrink-0"
            aria-label="Back to server"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <Avatar className="h-8 w-8 rounded-lg flex-shrink-0">
            {signedIconUrl && <AvatarImage src={signedIconUrl} />}
            <AvatarFallback className="rounded-lg text-xs font-bold bg-primary/20">
              {server.name.slice(0, 2).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{server.name}</p>
            <p className="text-[11px] text-muted-foreground">Server Settings</p>
          </div>
        </div>
        <div className="px-3 pt-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              placeholder="Search sections"
              className="h-9 border-transparent bg-muted/70 pl-9"
              aria-label="Search sections"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
          {groupedSections.map((group) => (
            <div key={group.label || "top"}>
              {group.label && (
                <p className="px-3 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                  {group.label}
                </p>
              )}
              {group.items.map((s) => navButton(s, activeSection === s.id))}
            </div>
          ))}
          {groupedSections.length === 0 && (
            <p className="px-3 py-4 text-sm text-muted-foreground">
              No sections match “{navQuery.trim()}”
            </p>
          )}
        </div>
        {dangerSection && (
          <div className="border-t border-sidebar-border p-2.5">
            {navButton(dangerSection, activeSection === "danger")}
          </div>
        )}
        <div className="border-t border-sidebar-border p-3 flex items-center gap-2 flex-shrink-0">
          <Avatar className="h-8 w-8">
            <AvatarImage src={user?.user_metadata?.avatar_url || user?.user_metadata?.picture || undefined} />
            <AvatarFallback className="text-xs">{(user?.email || "?")[0]?.toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium truncate">{user?.email}</p>
            <p className="text-[10px] text-muted-foreground">{isOwner ? "Owner" : "Member"}</p>
          </div>
        </div>
      </div>
      <div className="flex-1 min-w-0 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-6 py-8">
          {sectionContent(activeSection)}
        </div>
      </div>
    </div>
  );
}
