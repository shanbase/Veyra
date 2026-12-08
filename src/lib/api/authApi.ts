import { apiFetch } from '@/lib/api/nativeSession';

export type VeyraUser = {
  id: string;
  email: string;
  username: string;
  display_name: string;
  avatar_url?: string | null;
  user_metadata: { username: string; display_name: string };
};

export type AuthProfilePatch = Partial<Pick<VeyraUser, "username" | "display_name" | "avatar_url">>;

// Applies a just-saved identity patch to a cached auth user. Only defined
// patch fields change; user_metadata mirrors username/display_name because
// several consumers read the fallback from there.
export function mergeAuthUserProfile(
  user: VeyraUser | null | undefined,
  patch: AuthProfilePatch,
): VeyraUser | null | undefined {
  if (!user) return user;
  const merged: VeyraUser = { ...user };
  if (patch.username !== undefined) merged.username = patch.username;
  if (patch.display_name !== undefined) merged.display_name = patch.display_name;
  if (patch.avatar_url !== undefined) merged.avatar_url = patch.avatar_url;
  merged.user_metadata = { ...user.user_metadata };
  if (patch.username !== undefined) merged.user_metadata.username = patch.username;
  if (patch.display_name !== undefined) merged.user_metadata.display_name = patch.display_name;
  return merged;
}

let authChangeVersion = 0;
export function getAuthChangeVersion() { return authChangeVersion; }

export async function authRequest<T = { ok: boolean; message?: string }>(path: string, body?: Record<string, unknown>): Promise<T> {
  const response = await apiFetch(`/api/auth/${path}`, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    if (response.status === 404 || response.status === 405 || contentType.toLowerCase().includes("text/html")) {
      throw new Error("The Veyra API endpoint is missing from this deployment. Redeploy the latest Veyra API functions and try again.");
    }
    throw new Error("The authentication service returned an invalid response. Please try again shortly.");
  }
  let result: { error?: string };
  try {
    result = await response.json();
  } catch {
    throw new Error("The authentication service returned an invalid response. Please try again shortly.");
  }
  if (!response.ok) throw new Error(result.error || "Authentication request failed.");
  return result as T;
}

export function notifyAuthChanged(user?: VeyraUser | null) {
  authChangeVersion++;
  const detail = user === undefined ? {} : { resolved: true, user };
  window.dispatchEvent(new CustomEvent("veyra-auth-changed", { detail }));
}

export async function refreshAuthUser(): Promise<VeyraUser | null> {
  try {
    const { user } = await authRequest<{ user: VeyraUser }>("me");
    notifyAuthChanged(user);
    return user;
  } catch {
    notifyAuthChanged(null);
    return null;
  }
}
