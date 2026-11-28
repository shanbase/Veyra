import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { useNavigate } from "react-router-dom";
import { Pencil, Badge as BadgeIcon, Shield, User, Copy, Mic, Headphones, Settings, ChevronRight } from "lucide-react";
import { isStatusActive } from "@/lib/customStatus";
import { toast } from "@/hooks/use-toast";

interface Profile {
  id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio?: string | null;
  custom_status_text?: string | null;
  custom_status_emoji?: string | null;
  custom_status_expires_at?: string | null;
}

interface RightSidebarProps {
  userId?: string | null;
  onClose?: () => void;
}

export function RightSidebar({ userId, onClose }: RightSidebarProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const targetUserId = userId || user?.id;
    if (!targetUserId) return;

    setLoading(true);
    supabase
      .from("profiles")
      .select("*")
      .eq("id", targetUserId)
      .maybeSingle()
      .then(({ data }) => {
        setProfile(data);
        setLoading(false);
      });
  }, [userId, user?.id]);

  const copyUserId = () => {
    if (profile?.id) {
      navigator.clipboard.writeText(profile.id);
      toast({ title: "User ID copied to clipboard" });
    }
  };

  if (loading) {
    return (
      <div className="w-60 bg-sidebar-accent border-l border-sidebar-border flex items-center justify-center">
        <span className="text-muted-foreground">Loading...</span>
      </div>
    );
  }

  const isOwnProfile = !userId || userId === user?.id;

  return (
    <div className="w-60 bg-sidebar-accent border-l border-sidebar-border flex flex-col">
      <ScrollArea className="flex-1">
        <div className="p-4">
          {/* Profile Header */}
          <div className="relative mb-4">
            <div className="h-16 bg-gradient-to-b from-primary/20 to-transparent rounded-t-lg" />
            <Avatar className="h-16 w-16 absolute -bottom-8 left-4 border-4 border-sidebar-accent">
              <AvatarImage src={profile?.avatar_url || undefined} />
              <AvatarFallback>
                {profile?.username?.[0]?.toUpperCase() || "?"}
              </AvatarFallback>
            </Avatar>
          </div>

          <div className="mt-10">
            <h2 className="text-lg font-bold text-foreground">{profile?.display_name || profile?.username}</h2>
            <p className="text-sm text-muted-foreground">@{profile?.username}</p>
          </div>

          {/* Custom Status */}
          {isStatusActive(profile) && (
            <div className="mt-3 p-2 rounded bg-sidebar-background">
              <p className="text-sm text-foreground">
                {profile?.custom_status_emoji ? `${profile.custom_status_emoji} ` : ""}
                {profile?.custom_status_text}
              </p>
            </div>
          )}

          {/* Bio */}
          {profile?.bio && (
            <div className="mt-3">
              <p className="text-sm text-muted-foreground">{profile.bio}</p>
            </div>
          )}

          <Separator className="my-4" />

          {/* Profile Options - only for own profile */}
          {isOwnProfile && (
            <>
              <div className="space-y-1">
                <Button
                  variant="ghost"
                  className="w-full justify-between text-sm"
                  onClick={() => navigate("/settings")}
                >
                  <span className="flex items-center gap-2">
                    <Pencil className="h-4 w-4" />
                    Edit Profile
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </Button>

                <Button
                  variant="ghost"
                  className="w-full justify-between text-sm"
                  onClick={() => navigate("/settings")}
                >
                  <span className="flex items-center gap-2">
                    <BadgeIcon className="h-4 w-4" />
                    Badges
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </Button>

                <Button
                  variant="ghost"
                  className="w-full justify-between text-sm"
                  onClick={copyUserId}
                >
                  <span className="flex items-center gap-2">
                    <User className="h-4 w-4" />
                    Copy User ID
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>

              <Separator className="my-4" />
            </>
          )}

          {/* Account Management */}
          <div className="space-y-1">
            <Button
              variant="ghost"
              className="w-full justify-between text-sm"
              onClick={() => navigate("/settings")}
            >
              <span className="flex items-center gap-2">
                <Shield className="h-4 w-4" />
                Account Settings
              </span>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </ScrollArea>

      {/* Bottom User Status Bar */}
      {isOwnProfile && (
        <div className="p-2 border-t border-sidebar-border bg-sidebar-background">
          <div className="flex items-center gap-2 rounded-lg p-2 hover:bg-sidebar-accent cursor-pointer">
            <Avatar className="h-8 w-8">
              <AvatarImage src={profile?.avatar_url || undefined} />
              <AvatarFallback>
                {profile?.username?.[0]?.toUpperCase() || "?"}
              </AvatarFallback>
            </Avatar>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{profile?.display_name || profile?.username}</p>
              <p className="text-xs text-muted-foreground truncate">Online</p>
            </div>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" className="h-6 w-6">
                <Mic className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" className="h-6 w-6">
                <Headphones className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => navigate("/settings")}>
                <Settings className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
