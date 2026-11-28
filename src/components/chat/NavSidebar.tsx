import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Home, Users, MessageSquare, Settings, Megaphone, Globe } from "lucide-react";

interface NavSidebarProps {
  activeView: "home" | "friends" | "requests";
  onViewChange: (view: "home" | "friends" | "requests") => void;
}

export function NavSidebar({ activeView, onViewChange }: NavSidebarProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [friendRequestCount, setFriendRequestCount] = useState(0);
  const [unreadAnnouncementCount, setUnreadAnnouncementCount] = useState(0);

  useEffect(() => {
    if (!user) return;

    // Fetch friend request count
    const fetchFriendRequests = async () => {
      const { count } = await supabase
        .from("friend_requests")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending")
        .eq("receiver_id", user.id);
      setFriendRequestCount(count || 0);
    };

    // Fetch unread announcements
    const fetchUnreadAnnouncements = async () => {
      const { data: profile } = await supabase
        .from("profiles")
        .select("announcements_last_read_at")
        .eq("id", user.id)
        .maybeSingle();

      const lastRead = profile?.announcements_last_read_at;
      let query = supabase
        .from("announcement_messages")
        .select("*", { count: "exact", head: true });

      if (lastRead) {
        query = query.gt("created_at", lastRead);
      }

      const { count } = await query;
      setUnreadAnnouncementCount(count || 0);
    };

    fetchFriendRequests();
    fetchUnreadAnnouncements();

    // Subscribe to friend request changes
    const friendRequestChannel = supabase
      .channel(`friend-requests-nav:${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "friend_requests" },
        fetchFriendRequests
      )
      .subscribe();

    // Subscribe to announcement changes
    const announcementChannel = supabase
      .channel("announcements-nav")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "announcement_messages" },
        fetchUnreadAnnouncements
      )
      .subscribe();

    return () => {
      supabase.removeChannel(friendRequestChannel);
      supabase.removeChannel(announcementChannel);
    };
  }, [user]);

  const NavButton = ({
    icon: Icon,
    label,
    isActive,
    badge,
    onClick,
  }: {
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    isActive: boolean;
    badge?: number;
    onClick: () => void;
  }) => (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={`relative h-12 w-12 rounded-2xl transition-all ${
              isActive
                ? "bg-primary text-primary-foreground"
                : "bg-transparent text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            }`}
            onClick={onClick}
          >
            <Icon className="h-6 w-6" />
            {badge !== undefined && badge > 0 && (
              <Badge
                variant="destructive"
                className="absolute -top-1 -right-1 h-5 min-w-5 flex items-center justify-center rounded-full px-1 text-xs"
              >
                {badge > 99 ? "99+" : badge}
              </Badge>
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right" className="bg-sidebar-background text-sidebar-foreground border-sidebar-border">
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  return (
    <div className="flex flex-col items-center py-3 gap-2 w-[72px] bg-sidebar-background border-r border-sidebar-border">
      <NavButton
        icon={Home}
        label="Direct Messages"
        isActive={activeView === "home"}
        onClick={() => onViewChange("home")}
      />
      <NavButton
        icon={Users}
        label="Friends"
        isActive={activeView === "friends"}
        onClick={() => onViewChange("friends")}
      />
      <NavButton
        icon={MessageSquare}
        label="Message Requests"
        isActive={activeView === "requests"}
        badge={friendRequestCount}
        onClick={() => onViewChange("requests")}
      />
      <div className="flex-1" />
      <NavButton
        icon={Megaphone}
        label="Announcements"
        isActive={location.pathname === "/announcements"}
        badge={unreadAnnouncementCount}
        onClick={() => navigate("/announcements")}
      />
      <NavButton
        icon={Globe}
        label="Global Chat"
        isActive={location.pathname === "/global-chat"}
        onClick={() => navigate("/global-chat")}
      />
      <NavButton
        icon={Settings}
        label="Settings"
        isActive={location.pathname === "/settings"}
        onClick={() => navigate("/settings")}
      />
    </div>
  );
}
