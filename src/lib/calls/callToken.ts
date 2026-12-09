import { apiFetch } from "@/lib/api/nativeSession";

export interface CallTokenResponse {
  token: string;
  url: string;
  turn: { urls: string[]; username: string; credential: string } | null;
}

export interface CallTokenRequest {
  conversation_id?: string;
  channel_id?: string;
  video: boolean;
  /** True only for the caller starting a DM/group call — triggers an FCM ring to the other members. */
  initiator?: boolean;
}

/**
 * Fetches a LiveKit room token for a DM/group conversation or a voice
 * channel. The API validates membership/permissions server-side and returns
 * the LiveKit URL + TURN config compiled from server env, so clients never
 * see call secrets.
 */
export async function fetchCallToken(req: CallTokenRequest): Promise<CallTokenResponse> {
  const res = await apiFetch("/api/calls/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      conversation_id: req.conversation_id,
      channel_id: req.channel_id,
      video: req.video,
      initiator: !!req.initiator,
    }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || "Could not start the call.");
  }
  return (await res.json()) as CallTokenResponse;
}
