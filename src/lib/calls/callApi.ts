import { apiFetch } from "@/lib/api/nativeSession";

export interface CallSessionInfo {
  id: string;
  conversation_id: string;
  caller_id: string;
  video: boolean;
  state: "ringing" | "active" | string;
  rang_at?: string;
  answered_at?: string | null;
  /** Group calls only: set on the still-ringing session when this member
   *  declined on another device (per-user decline). */
  declined_user_id?: string;
}

export interface CallHistoryEntry {
  id: string;
  conversation_id: string;
  caller_id: string;
  video: boolean;
  outcome: "completed" | "declined" | "missed" | "cancelled" | string;
  rang_at: string;
  answered_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  caller_name?: string | null;
  caller_username?: string | null;
  caller_avatar?: string | null;
}

async function callApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(data?.error || "Call request failed.");
  return data as T;
}

export async function startCallSession(conversationId: string, video: boolean): Promise<{ call_id: string; room?: string }> {
  return callApi("/api/calls/start", {
    method: "POST",
    body: JSON.stringify({ conversation_id: conversationId, video }),
  });
}

export async function callAction(callId: string, action: "accept" | "decline" | "cancel" | "end" | "expire" | "join" | "leave"): Promise<{ state?: string }> {
  return callApi("/api/calls/action", {
    method: "POST",
    body: JSON.stringify({ call_id: callId, action }),
  });
}

export async function getCallState(conversationId: string): Promise<CallSessionInfo | null> {
  const data = await callApi<{ call: CallSessionInfo | null }>(
    `/api/calls/state?conversation_id=${encodeURIComponent(conversationId)}`,
  );
  return data.call;
}

export async function getCallHistory(conversationId: string, before?: string | null): Promise<CallHistoryEntry[]> {
  const params = new URLSearchParams({ conversation_id: conversationId, limit: "50" });
  if (before) params.set("before", before);
  const data = await callApi<{ calls: CallHistoryEntry[] }>(`/api/calls/history?${params}`);
  return data.calls || [];
}

export interface RecentCallOutcome {
  conversation_id: string;
  outcome: string;
  video: boolean;
  rang_at: string;
  caller_id: string;
}

export async function getRecentCallOutcomes(): Promise<RecentCallOutcome[]> {
  const data = await callApi<{ calls: RecentCallOutcome[] }>("/api/calls/recents");
  return data.calls || [];
}
