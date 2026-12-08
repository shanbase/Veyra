import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Loader2, Mail } from "lucide-react";
import { toast } from "@/hooks/use-toast";

interface MessageRequestRow {
  conversation_id: string;
  created_at: string;
  other_user_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return ">30d ago";
}

export default function MessageRequestsPage({ onBack }: { onBack?: () => void }) {
  const navigate = useNavigate();
  const [requests, setRequests] = useState<MessageRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    const { data, error } = await supabase.rpc("get_user_message_requests");
    if (!error && data) setRequests(data as MessageRequestRow[]);
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const respond = async (conversationId: string, accept: boolean) => {
    if (busyId) return;
    setBusyId(conversationId);
    const previous = requests;
    setRequests((prev) => prev.filter((r) => r.conversation_id !== conversationId));
    const { error } = await supabase.rpc("respond_message_request", {
      _conversation_id: conversationId,
      _accept: accept,
    });
    setBusyId(null);
    if (error) {
      setRequests(previous);
      toast({ title: "Error", description: error.message, variant: "destructive" });
      return;
    }
    toast({
      title: accept ? "Message request accepted" : "Message request declined",
    });
    if (accept) {
      navigate(`/chat?c=${conversationId}`);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 items-center gap-2 border-b border-border px-3 sm:px-4">
        {onBack && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-ml-1 h-8 w-8 sm:hidden"
            onClick={onBack}
            aria-label="Back"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
        )}
        <span className="flex items-center gap-1.5 font-semibold">
          <Mail className="h-5 w-5 text-muted-foreground" />
          Message Requests
        </span>
        <span className="mx-1 hidden h-6 w-px bg-border sm:block" />
        <span className="rounded-md bg-accent px-2.5 py-1 text-sm font-medium text-accent-foreground">
          Requests
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <p className="px-4 pb-1 pt-4 text-xs font-semibold text-muted-foreground">
          Pending Requests — {requests.length}
        </p>
        {loading ? (
          <div className="flex items-center justify-center py-16 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : requests.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            No pending message requests.
          </p>
        ) : (
          <div className="mx-3 mb-4 mt-1 space-y-2 sm:mx-4">
            {requests.map((request) => (
              <button
                key={request.conversation_id}
                type="button"
                onClick={() => navigate(`/chat?c=${request.conversation_id}`)}
                className="flex w-full items-center gap-3 rounded-xl bg-accent/40 px-3 py-2.5 text-left transition-colors hover:bg-accent/60"
              >
                <Avatar className="h-10 w-10 flex-shrink-0">
                  <AvatarImage src={request.avatar_url || undefined} />
                  <AvatarFallback>{request.username?.[0]?.toUpperCase() || "?"}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-medium leading-tight">
                    {request.display_name || request.username}
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                      {request.username}
                    </span>
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                      {timeAgo(request.created_at)}
                    </span>
                  </p>
                  <p className="truncate text-xs leading-tight text-muted-foreground">
                    Not friends
                  </p>
                </div>
                <span className="flex flex-shrink-0 items-center gap-2">
                  <span
                    role="button"
                    tabIndex={0}
                    className="inline-flex h-8 items-center rounded-md bg-background/60 px-3 text-sm font-medium transition-colors hover:bg-background"
                    onClick={(e) => {
                      e.stopPropagation();
                      void respond(request.conversation_id, false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        void respond(request.conversation_id, false);
                      }
                    }}
                  >
                    {busyId === request.conversation_id ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Decline"
                    )}
                  </span>
                  <span
                    role="button"
                    tabIndex={0}
                    className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
                    onClick={(e) => {
                      e.stopPropagation();
                      void respond(request.conversation_id, true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        void respond(request.conversation_id, true);
                      }
                    }}
                  >
                    Accept DM
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
