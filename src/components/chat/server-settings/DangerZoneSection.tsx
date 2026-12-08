import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, Trash2, LogOut, AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { deleteServer, leaveServer, type ServerDetail } from "@/lib/chat/servers";

interface DangerZoneSectionProps {
  detail: ServerDetail;
  isOwner: boolean;
  onDeleted: () => void;
  onLeft: () => void;
}

export function DangerZoneSection({ detail, isOwner, onDeleted, onLeft }: DangerZoneSectionProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [deleteText, setDeleteText] = useState("");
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

      <div className="rounded-lg border border-destructive/40 divide-y divide-destructive/20">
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
        )}
      </div>

      <AlertDialog
        open={confirmDelete}
        onOpenChange={(open) => {
          setConfirmDelete(open);
          if (!open) setDeleteText("");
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
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={busy || deleteText !== detail.server.name}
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
    </div>
  );
}
