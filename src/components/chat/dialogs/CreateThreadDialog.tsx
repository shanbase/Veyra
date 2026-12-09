import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Loader2, Lock, MessageSquare } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { createThread } from "@/lib/chat/servers";
import type { Message } from "@/components/chat/messages/types";
import type { MentionCandidate } from "@/components/chat/composer/MentionAutocomplete";

interface CreateThreadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: Pick<Message, "id" | "content"> | null;
  members: MentionCandidate[];
  canCreatePrivate: boolean;
  onCreated: (threadId: string, messageId: string) => void;
}

export function CreateThreadDialog({
  open, onOpenChange, message, members, canCreatePrivate, onCreated,
}: CreateThreadDialogProps) {
  const [isPrivate, setIsPrivate] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (open) {
      setIsPrivate(false);
      setSelectedIds([]);
    }
  }, [open]);

  const snippet = message
    ? String(message.content || "").replace(/\s+/g, " ").trim().slice(0, 80)
    : "";

  const toggleMember = (id: string, checked: boolean) => {
    setSelectedIds((prev) => (checked ? [...prev, id] : prev.filter((x) => x !== id)));
  };

  const handleCreate = async () => {
    if (!message || creating) return;
    setCreating(true);
    try {
      const result = await createThread(message.id, {
        private: isPrivate,
        member_ids: isPrivate ? selectedIds : [],
      });
      onOpenChange(false);
      onCreated(result.thread_id, message.id);
    } catch (error: any) {
      toast({ title: "Couldn't create thread", description: error.message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create Thread</DialogTitle>
          <DialogDescription>
            Start a focused side conversation from this message. The thread is named after the parent message.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="flex items-start gap-2.5 rounded-lg border border-border p-3">
            <MessageSquare className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
            <p className="min-w-0 truncate text-sm text-muted-foreground">{snippet || "Message"}</p>
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 flex-shrink-0 text-muted-foreground" />
              <div className="space-y-0.5">
                <Label htmlFor="thread-private" className="text-sm font-medium">Private thread</Label>
                <p className="text-xs text-muted-foreground">
                  {canCreatePrivate
                    ? "Only invited members and moderators with Manage Messages can view this thread."
                    : "You need the Create Private Threads permission to start a private thread."}
                </p>
              </div>
            </div>
            <Switch
              id="thread-private"
              checked={isPrivate}
              onCheckedChange={setIsPrivate}
              disabled={!canCreatePrivate}
            />
          </div>
          {isPrivate && canCreatePrivate && (
            <div className="space-y-2">
              <Label className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Members to invite
              </Label>
              {members.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No other channel members to invite. Moderators can still access this thread.
                </p>
              ) : (
                <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border p-2">
                  {members.map((member) => (
                    <label key={member.id} className="flex cursor-pointer items-center gap-2.5 rounded px-1.5 py-1 hover:bg-sidebar-accent/50">
                      <Checkbox
                        checked={selectedIds.includes(member.id)}
                        onCheckedChange={(checked) => toggleMember(member.id, checked === true)}
                      />
                      <span className="truncate text-sm">{member.display_name || member.username}</span>
                      <span className="truncate text-xs text-muted-foreground">@{member.username}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void handleCreate()} disabled={creating || !message}>
            {creating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create Thread
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
