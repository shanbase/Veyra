import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export type AppRole = "user" | "admin" | "super_admin";

interface UserRoleState {
  role: AppRole | null;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  loading: boolean;
}

// Several components mount useUserRole at once (badges, nav, admin gates).
// Share one in-flight request and cache the result briefly so a role check
// costs a single API call per user per minute instead of one per component.
const ROLE_CACHE_TTL_MS = 60_000;
const roleCache = new Map<string, { role: AppRole | null; expiresAt: number }>();
const roleRequests = new Map<string, Promise<AppRole | null>>();

async function fetchRole(userId: string): Promise<AppRole | null> {
  const cached = roleCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.role;

  let request = roleRequests.get(userId);
  if (!request) {
    request = (async () => {
      try {
        const { data, error } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", userId)
          .maybeSingle();
        if (error) {
          console.error("[useUserRole] Error fetching user role:", error);
          return null;
        }
        return (data?.role as AppRole | undefined) || "user";
      } catch (err) {
        console.error("[useUserRole] Error fetching user role:", err);
        return null;
      } finally {
        roleRequests.delete(userId);
      }
    })();
    roleRequests.set(userId, request);
  }

  const role = await request;
  roleCache.set(userId, { role, expiresAt: Date.now() + ROLE_CACHE_TTL_MS });
  return role;
}

export function useUserRole(): UserRoleState {
  const { user, loading: authLoading } = useAuth();
  const [role, setRole] = useState<AppRole | null>(null);
  const [roleLoading, setRoleLoading] = useState(true);

  useEffect(() => {
    // Don't fetch role until auth is done loading
    if (authLoading) {
      setRoleLoading(true);
      return;
    }

    if (!user) {
      setRole(null);
      setRoleLoading(false);
      return;
    }

    let isMounted = true;

    const loadRole = async () => {
      setRoleLoading(true);
      const next = await fetchRole(user.id);
      if (!isMounted) return;
      setRole(next);
      setRoleLoading(false);
    };

    void loadRole();

    return () => {
      isMounted = false;
    };
  }, [user, authLoading]);

  // Loading is true if either auth is loading OR role is loading
  const loading = authLoading || roleLoading;

  return {
    role,
    isAdmin: role === "admin" || role === "super_admin",
    isSuperAdmin: role === "super_admin",
    loading,
  };
}
