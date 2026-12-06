import { useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/hooks/use-toast";
import { Loader2, Compass } from "lucide-react";
import { joinServerByCode } from "@/lib/chat/servers";

interface JoinServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onJoined: (serverId: string, channelId: string | null) => void;
}

// Accepts a bare code or a full invite URL (/invite/<code>).
function parseCode(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/\/invite\/([A-Za-z0-9]+)/);
  return match ? match[1] : trimmed;
}

export function JoinServerDialog({ open, onOpenChange, onJoined }: JoinServerDialogProps) {
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);

  const handleJoin = async () => {
    const clean = parseCode(code);
    if (!clean || joining) return;
    setJoining(true);
    try {
      const result = await joinServerByCode(clean);
      toast({ title: result.already_member ? "Already a member" : "Welcome to the server!" });
      onOpenChange(false);
      setCode("");
      onJoined(result.server_id, result.channel_id);
    } catch (error: any) {
      toast({ title: "Couldn't join server", description: error.message, variant: "destructive" });
    } finally {
      setJoining(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Compass className="h-5 w-5" />
            Join a server
          </DialogTitle>
          <DialogDescription>
            Enter an invite code or paste an invite link from a friend.
          </DialogDescription>
        </DialogHeader>
        <div className="py-2">
          <Input
            placeholder="Invite code or link"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void handleJoin()}
            autoFocus
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={joining}>
            Cancel
          </Button>
          <Button onClick={handleJoin} disabled={!code.trim() || joining}>
            {joining && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Join Server
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
