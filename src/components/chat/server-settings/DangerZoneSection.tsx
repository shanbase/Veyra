import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, Trash2, LogOut, AlertTriangle, Crown } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/hooks/useAuth";
import { deleteServer, leaveServer, transferServerOwnership, type ServerDetail } from "@/lib/chat/servers";

interface DangerZoneSectionProps {
  detail: ServerDetail;
  isOwner: boolean;
  onDeleted: () => void;
  onLeft: () => void;
  onChanged?: () => void;
}

export function DangerZoneSection({ detail, isOwner, onDeleted, onLeft, onChanged }: DangerZoneSectionProps) {
  const { user } = useAuth();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [deleteText, setDeleteText] = useState("");
  const [transferText, setTransferText] = useState("");
  const [transferTargetId, setTransferTargetId] = useState("");
  const [understandDelete, setUnderstandDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleDelete = async () => {
    setBusy(true);
    try {
      await deleteServer(detail.server.id);
      toast({ title: `"${detail.server.name}" has been deleted` });
      setConfirmDelete(false);
      onDeleted();
    } catch (error: any) {
      toast({ title: "Couldn't delete server", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleLeave = async () => {
    setBusy(true);
    try {
      await leaveServer(detail.server.id);
      toast({ title: `You left "${detail.server.name}"` });
      setConfirmLeave(false);
      onLeft();
    } catch (error: any) {
      toast({ title: "Couldn't leave server", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const transferCandidates = detail.members.filter((m) => m.user_id !== user?.id);
  const handleTransfer = async () => {
    if (!transferTargetId) return;
    setBusy(true);
    try {
      await transferServerOwnership(detail.server.id, transferTargetId);
      const target = detail.members.find((m) => m.user_id === transferTargetId);
      toast({ title: `Ownership transferred to ${target?.nickname || target?.display_name || target?.username || "the new owner"}` });
      setConfirmTransfer(false);
      setTransferText("");
      setTransferTargetId("");
      onChanged?.();
    } catch (error: any) {
      toast({ title: "Couldn't transfer ownership", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-destructive flex items-center gap-2">
          <AlertTriangle className="h-5 w-5" /> Danger Zone
        </h2>
        <p className="text-sm text-muted-foreground mt-0.5">
          Irreversible and destructive actions.
        </p>
      </div>

      <div className="rounded-xl border border-destructive/40 bg-white/[0.02] divide-y divide-destructive/20">
        {!isOwner && (
          <div className="p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Leave Server</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                You'll lose access to all channels. Rejoining requires a new invite.
              </p>
            </div>
            <Button variant="outline" className="text-destructive border-destructive/40 hover:bg-destructive/10 flex-shrink-0" onClick={() => setConfirmLeave(true)}>
              <LogOut className="h-4 w-4 mr-1" /> Leave
            </Button>
          </div>
        )}
        {isOwner && (
          <>
            <div className="p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Transfer Ownership</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Hand server ownership to another member. You will keep your roles and permissions.
                </p>
              </div>
              <Button variant="outline" className="flex-shrink-0" onClick={() => setConfirmTransfer(true)}>
                <Crown className="h-4 w-4 mr-1" /> Transfer
              </Button>
            </div>
            <div className="p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Delete Server</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Permanently deletes "{detail.server.name}", all channels, roles and messages.
                  This cannot be undone.
                </p>
              </div>
              <Button variant="destructive" className="flex-shrink-0" onClick={() => setConfirmDelete(true)}>
                <Trash2 className="h-4 w-4 mr-1" /> Delete
              </Button>
            </div>
          </>
        )}
      </div>

      <AlertDialog
        open={confirmDelete}
        onOpenChange={(open) => {
          setConfirmDelete(open);
          if (!open) { setDeleteText(""); setUnderstandDelete(false); }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {detail.server.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the server, all channels, roles, invites and every
              message ever sent. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 py-2">
            <p className="text-sm text-muted-foreground">
              Type <span className="font-mono font-semibold text-foreground">{detail.server.name}</span> to
              confirm:
            </p>
            <Input
              value={deleteText}
              onChange={(e) => setDeleteText(e.target.value)}
              placeholder={detail.server.name}
              autoFocus
            />
            <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-sm text-muted-foreground">
              <Checkbox
                checked={understandDelete}
                onCheckedChange={(checked) => setUnderstandDelete(checked === true)}
              />
              I understand that this action cannot be undone.
            </label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={busy || deleteText !== detail.server.name || !understandDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Delete Server
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmLeave} onOpenChange={setConfirmLeave}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave {detail.server.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              You'll lose access to all channels and messages. You'll need a new invite to rejoin.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleLeave} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Leave Server
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmTransfer}
        onOpenChange={(open) => {
          setConfirmTransfer(open);
          if (!open) { setTransferText(""); setTransferTargetId(""); }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Transfer ownership of {detail.server.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The new owner gets full control of the server immediately. You keep your current
              roles and permissions, so choose someone you trust.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <p className="text-sm text-muted-foreground">New owner</p>
              <Select value={transferTargetId} onValueChange={setTransferTargetId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a member…" />
                </SelectTrigger>
                <SelectContent>
                  {transferCandidates.map((m) => (
                    <SelectItem key={m.user_id} value={m.user_id}>
                      {m.nickname || m.display_name || m.username}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {transferCandidates.length === 0 ? (
                <p className="text-xs text-muted-foreground">No other members to transfer ownership to.</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <p className="text-sm text-muted-foreground">
                Type <span className="font-mono font-semibold text-foreground">{detail.server.name}</span> to
                confirm:
              </p>
              <Input
                value={transferText}
                onChange={(e) => setTransferText(e.target.value)}
                placeholder={detail.server.name}
              />
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleTransfer}
              disabled={busy || !transferTargetId || transferText !== detail.server.name}
            >
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Transfer Ownership
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
