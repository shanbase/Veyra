import { useEffect, useState } from "react";
import { authRequest, getAuthChangeVersion, mergeAuthUserProfile, notifyAuthChanged, type AuthProfilePatch, type VeyraUser } from "@/lib/api/authApi";
import { setMariaDbRealtimeUserId } from "@/integrations/supabase/api-realtime";
import { clearNativeSessionToken } from "@/lib/api/nativeSession";
import { clearPasswordRecoveryFlag } from "@/lib/api/passwordRecoveryFlag";
import { clearServerCache } from "@/lib/chat/serverCache";

let currentUser: VeyraUser | null | undefined;
let loadedAuthVersion = -1;
let currentUserRequest: Promise<void> | null = null;
const authListeners = new Set<(user: VeyraUser | null) => void>();

function setCurrentUser(user: VeyraUser | null, version = getAuthChangeVersion()) {
  const wasAuthenticated = !!currentUser;
  currentUser = user;
  loadedAuthVersion = version;
  if (user || wasAuthenticated) {
    setMariaDbRealtimeUserId(user?.id ?? null);
  }
  authListeners.forEach((listener) => listener(user));
}

function loadCurrentUser(force = false) {
  if (!force && currentUser !== undefined && loadedAuthVersion === getAuthChangeVersion()) return Promise.resolve();
  if (currentUserRequest) return currentUserRequest;
  const requestVersion = getAuthChangeVersion();
  currentUserRequest = authRequest<{ user: VeyraUser }>("me")
    .then(({ user }) => setCurrentUser(user, requestVersion))
    .catch(() => setCurrentUser(null, requestVersion))
    .then(() => undefined)
    .finally(() => {
      currentUserRequest = null;
      if (loadedAuthVersion !== getAuthChangeVersion()) void loadCurrentUser(true);
    });
  return currentUserRequest;
}

// Kick off the session check during initial script evaluation so it overlaps
// with route-chunk downloads instead of serializing after first render.
export function preloadAuth() {
  void loadCurrentUser();
}

// Pushes a just-saved identity patch (username, display_name, avatar_url)
// into the cached auth user so own-profile surfaces update immediately,
// without waiting for a reload or a server round trip. Callers must only
// invoke this after the profile update itself succeeded.
export function syncAuthUserProfile(patch: AuthProfilePatch): VeyraUser | null {
  if (!currentUser) return null;
  const merged = mergeAuthUserProfile(currentUser, patch);
  if (!merged) return null;
  setCurrentUser(merged);
  return merged;
}

let lastResumeAuthRefresh = 0;
const RESUME_AUTH_REFRESH_MS = 60_000;

export function useAuth() {
  const [user, setUser] = useState<VeyraUser | null>(currentUser ?? null);
  const [loading, setLoading] = useState(currentUser === undefined);

  useEffect(() => {
    let active = true;
    const listener = (nextUser: VeyraUser | null) => {
      if (!active) return;
      setUser(nextUser);
      setLoading(false);
    };
    const handleAuthChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ resolved?: boolean; user?: VeyraUser | null }>).detail;
      if (detail?.resolved) setCurrentUser(detail.user ?? null);
      else void loadCurrentUser(true);
    };
    authListeners.add(listener);
    window.addEventListener("veyra-auth-changed", handleAuthChanged);
    // Mobile shells (Android WebView) can stay alive for days without a
    // reload, so the startup auth load alone leaves own-profile surfaces
    // stale after edits made elsewhere. Refresh once per minute whenever
    // the app becomes visible again; loadCurrentUser dedupes in-flight calls.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastResumeAuthRefresh < RESUME_AUTH_REFRESH_MS) return;
      lastResumeAuthRefresh = now;
      void loadCurrentUser(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    if (currentUser === undefined || loadedAuthVersion !== getAuthChangeVersion()) {
      setLoading(true);
      void loadCurrentUser(true);
    }
    else setLoading(false);
    return () => {
      active = false;
      authListeners.delete(listener);
      window.removeEventListener("veyra-auth-changed", handleAuthChanged);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const signOut = async () => {
    await authRequest("logout", {});
    await clearNativeSessionToken();
    clearPasswordRecoveryFlag();
    clearServerCache();
    notifyAuthChanged(null);
    setCurrentUser(null);
  };

  return { user, session: user ? { user } : null, loading, signOut };
}
