import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Loader2, Users, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { joinServerByCode } from "@/lib/chat/servers";

export default function InvitePage() {
  const { code } = useParams<{ code: string }>();
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate(`/auth?returnTo=${encodeURIComponent(`/invite/${code}`)}`, { replace: true });
      return;
    }
    if (!code) {
      navigate("/chat", { replace: true });
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const result = await joinServerByCode(code);
        if (cancelled) return;
        const target = result.channel_id
          ? `/s/${result.server_id}?ch=${result.channel_id}`
          : `/s/${result.server_id}`;
        navigate(target, { replace: true });
      } catch (e: any) {
        if (!cancelled) setError(e?.message || "This invite link is invalid or expired.");
      }
    })();
    return () => { cancelled = true; };
  }, [code, user, loading, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 text-center space-y-4">
        {error ? (
          <>
            <AlertTriangle className="h-10 w-10 text-destructive mx-auto" />
            <h1 className="text-lg font-semibold">Can't join server</h1>
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button onClick={() => navigate("/chat")} className="w-full">Go to chats</Button>
          </>
        ) : (
          <>
            <Loader2 className="h-10 w-10 animate-spin text-primary mx-auto" />
            <h1 className="text-lg font-semibold flex items-center justify-center gap-2">
              <Users className="h-5 w-5" /> Joining server…
            </h1>
            <p className="text-sm text-muted-foreground">Hold on while we add you.</p>
          </>
        )}
      </div>
    </div>
  );
}
