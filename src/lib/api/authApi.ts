import { apiFetch } from '@/lib/api/nativeSession';

export type VeyraUser = {
  id: string;
  email: string;
  username: string;
  display_name: string;
  avatar_url?: string | null;
  user_metadata: { username: string; display_name: string };
};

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

// Fetches /api/auth/me with the current credentials and publishes the result
// synchronously so route guards see the user before navigation. Call this
// after storing a new session token and BEFORE navigate() — otherwise the
// destination can bounce back to /auth while the user fetch is in flight.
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

