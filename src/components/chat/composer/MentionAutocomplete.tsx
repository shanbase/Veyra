import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { supabase } from "@/integrations/supabase/client";
import { AtSign, Hash, Users } from "lucide-react";

export interface MentionCandidate {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface MentionRoleCandidate {
  id: string;
  name: string;
  color: string | null;
  mentionable: boolean;
  is_everyone?: boolean;
}

export interface MentionChannelCandidate {
  id: string;
  name: string;
}

interface MentionAutocompleteProps {
  query: string;
  scope: "dm" | "global" | "announcements";
  dmMembers?: MentionCandidate[];
  mentionRoles?: MentionRoleCandidate[];
  mentionChannels?: MentionChannelCandidate[];
  mode?: "mention" | "channel";
  allowEveryone: boolean;
  anchorEl: HTMLElement | null;
  onSelect: (value: string) => void;
  onDismiss: () => void;
  registerKeyHandler?: (handler: (e: KeyboardEvent) => boolean) => void;
}

const PAGE = 8;

export function MentionAutocomplete({
  query,
  scope,
  dmMembers = [],
  mentionRoles = [],
  mentionChannels = [],
  mode = "mention",
  allowEveryone,
  anchorEl,
  onSelect,
  onDismiss,
  registerKeyHandler,
}: MentionAutocompleteProps) {
  const [results, setResults] = useState<MentionCandidate[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (mode === "channel") {
      setResults([]);
      setActiveIdx(0);
      return;
    }
    let cancelled = false;
    const q = query.trim().toLowerCase();
    if (scope === "dm") {
      const filtered = dmMembers.filter(
        (m) =>
          !q ||
          m.username.toLowerCase().includes(q) ||
          (m.display_name?.toLowerCase().includes(q) ?? false),
      );
      setResults(filtered.slice(0, PAGE));
      setActiveIdx(0);
      return;
    }
    const run = async () => {
      let query = supabase
        .from("profiles")
        .select("id, username, display_name, avatar_url")
        .order("username", { ascending: true })
        .limit(PAGE);
      if (q) {
        query = query.or(`username.ilike.${q}%,display_name.ilike.${q}%`);
      }
      const { data } = await query;
      if (cancelled) return;
      setResults((data || []) as MentionCandidate[]);
      setActiveIdx(0);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [query, scope, dmMembers, mode]);

  const qLower = query.trim().toLowerCase();
  const showEveryone = useMemo(() => {
    if (!allowEveryone) return false;
    return !qLower || "everyone".startsWith(qLower);
  }, [allowEveryone, qLower]);

  const showHere = useMemo(() => {
    if (!allowEveryone) return false;
    return !qLower || "here".startsWith(qLower);
  }, [allowEveryone, qLower]);

  const filteredRoles = useMemo(
    () => mentionRoles.filter(
      (r) => !r.is_everyone && (r.mentionable || allowEveryone) && (!qLower || r.name.toLowerCase().includes(qLower)),
    ),
    [mentionRoles, allowEveryone, qLower],
  );

  const filteredChannels = useMemo(
    () => mentionChannels.filter((c) => !qLower || c.name.toLowerCase().includes(qLower)).slice(0, PAGE),
    [mentionChannels, qLower],
  );

  const items = useMemo(() => {
    const arr: Array<
      | { kind: "everyone" }
      | { kind: "here" }
      | { kind: "role"; role: MentionRoleCandidate }
      | { kind: "channel"; channel: MentionChannelCandidate }
      | { kind: "user"; user: MentionCandidate }
    > = [];
    if (mode === "channel") {
      filteredChannels.forEach((c) => arr.push({ kind: "channel", channel: c }));
      return arr;
    }
    if (showEveryone) arr.push({ kind: "everyone" });
    if (showHere) arr.push({ kind: "here" });
    filteredRoles.forEach((r) => arr.push({ kind: "role", role: r }));
    results.forEach((u) => arr.push({ kind: "user", user: u }));
    return arr;
  }, [mode, showEveryone, showHere, filteredRoles, filteredChannels, results]);

  useEffect(() => {
    setActiveIdx((idx) => Math.min(idx, Math.max(0, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    if (!registerKeyHandler) return;
    const handler = (e: KeyboardEvent): boolean => {
      if (items.length === 0) return false;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => (i + 1) % items.length);
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const it = items[activeIdx];
        if (it?.kind === "everyone") onSelect("everyone");
        else if (it?.kind === "here") onSelect("here");
        else if (it?.kind === "role") onSelect(`<@&${it.role.id}>`);
        else if (it?.kind === "channel") onSelect(`<#${it.channel.id}>`);
        else if (it?.kind === "user") onSelect(it.user.username);
        return true;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onDismiss();
        return true;
      }
      return false;
    };
    registerKeyHandler(handler);
    return () => registerKeyHandler(() => false);
  }, [items, activeIdx, onSelect, onDismiss, registerKeyHandler]);

  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!anchorEl) return;
    const update = () => {
      const r = anchorEl.getBoundingClientRect();
      setPos({
        left: r.left,
        bottom: window.innerHeight - r.top + 6,
      });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchorEl]);

  if (!pos || items.length === 0) return null;

  return (
    <div
      ref={panelRef}
      style={{ position: "fixed", left: pos.left, bottom: pos.bottom, zIndex: 60 }}
      className="w-72 max-w-[90vw] rounded-lg border border-border bg-popover shadow-lg overflow-hidden"
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="px-3 py-1.5 text-[11px] uppercase tracking-wide text-muted-foreground border-b border-border flex items-center gap-1.5">
        {mode === "channel" ? <Hash className="h-3 w-3" /> : <AtSign className="h-3 w-3" />}
        {mode === "channel" ? <>Channels matching “{query}”</> : <>Members matching “{query}”</>}
      </div>
      <div className="max-h-64 overflow-y-auto py-1">
        {items.map((it, idx) => {
          const isActive = idx === activeIdx;
          if (it.kind === "everyone") {
            return (
              <button
                key="everyone"
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => onSelect("everyone")}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left ${
                  isActive ? "bg-accent" : ""
                }`}
              >
                <div className="h-7 w-7 rounded-full bg-destructive/20 text-destructive flex items-center justify-center">
                  <Users className="h-3.5 w-3.5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-destructive">@everyone</div>
                  <div className="text-xs text-muted-foreground truncate">
                    Notify everyone in this channel
                  </div>
                </div>
              </button>
            );
          }
          if (it.kind === "here") {
            return (
              <button
                key="here"
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => onSelect("here")}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left ${isActive ? "bg-accent" : ""}`}
              >
                <div className="h-7 w-7 rounded-full bg-primary/20 text-primary flex items-center justify-center">
                  <Users className="h-3.5 w-3.5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-primary">@here</div>
                  <div className="text-xs text-muted-foreground truncate">Notify online members in this channel</div>
                </div>
              </button>
            );
          }
          if (it.kind === "role") {
            const r = it.role;
            return (
              <button
                key={r.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => onSelect(`<@&${r.id}>`)}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left ${isActive ? "bg-accent" : ""}`}
              >
                <div className="h-7 w-7 rounded-full flex items-center justify-center flex-shrink-0" style={{ backgroundColor: r.color ? `${r.color}2e` : "var(--muted)" }}>
                  <AtSign className="h-3.5 w-3.5" style={{ color: r.color || undefined }} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate" style={{ color: r.color || undefined }}>@{r.name}</div>
                  <div className="text-xs text-muted-foreground truncate">
                    {r.mentionable ? "Role · anyone can mention" : "Role · pinned with Mention Everyone"}
                  </div>
                </div>
              </button>
            );
          }
          if (it.kind === "channel") {
            const c = it.channel;
            return (
              <button
                key={c.id}
                type="button"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => onSelect(`<#${c.id}>`)}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left ${isActive ? "bg-accent" : ""}`}
              >
                <div className="h-7 w-7 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                  <Hash className="h-3.5 w-3.5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium truncate">#{c.name}</div>
                  <div className="text-xs text-muted-foreground truncate">Link this channel</div>
                </div>
              </button>
            );
          }
          const u = it.user;
          return (
            <button
              key={u.id}
              type="button"
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => onSelect(u.username)}
              className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left ${
                isActive ? "bg-accent" : ""
              }`}
            >
              <Avatar className="h-7 w-7">
                <AvatarImage src={u.avatar_url || undefined} />
                <AvatarFallback className="text-[10px]">
                  {u.username[0]?.toUpperCase() || "?"}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">
                  {u.display_name || u.username}
                </div>
                <div className="text-xs text-muted-foreground truncate">
                  @{u.username}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
