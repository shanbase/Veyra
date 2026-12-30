import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { authRequest } from "@/lib/api/authApi";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, Mail, MonitorSmartphone, TriangleAlert } from "lucide-react";
import PasswordSettings from "@/components/settings/PasswordSettings";

interface SessionRow {
  id: string;
  created_at: string;
  expires_at: string;
  current: boolean;
}

function formatSessionDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

/**
 * Account management: email, password, active sessions, and the danger
 * zone. Username and the app-update/sign-out card are rendered by the
 * Settings page around this (they own their state/handlers there).
 */
export function AccountSettings() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);

  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disabling, setDisabling] = useState(false);

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);

  const loadSessions = useCallback(async () => {
    try {
      const result = await authRequest<{ sessions: SessionRow[] }>("sessions");
      setSessions(result.sessions || []);
    } catch {
      setSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const leaveToAuth = async (message: string) => {
    toast({ title: message });
    await signOut();
    navigate("/auth");
  };

  const handleChangeEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim() || !emailPassword) return;
    setSavingEmail(true);
    try {
      const result = await authRequest("change-email", {
        email: newEmail.trim(),
        current_password: emailPassword,
      });
      await leaveToAuth(result.message || "Email changed. Verify your new address, then sign in.");
    } catch (error) {
      setSavingEmail(false);
      toast({
        title: "Could not change email",
        description: error instanceof Error ? error.message : "Something went wrong.",
        variant: "destructive",
      });
    }
  };

  const revokeSession = async (id: string) => {
    setRevokingId(id);
    try {
      await authRequest("sessions/revoke", { session_id: id });
      toast({ title: "Session revoked" });
      await loadSessions();
    } catch (error) {
      toast({ title: "Could not revoke session", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally {
      setRevokingId(null);
    }
  };

  const revokeOthers = async () => {
    setRevokingOthers(true);
    try {
      await authRequest("sessions/revoke", { others: true });
      toast({ title: "Other sessions revoked" });
      await loadSessions();
    } catch (error) {
      toast({ title: "Could not revoke sessions", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally {
      setRevokingOthers(false);
    }
  };

  const handleDisable = async () => {
    setDisabling(true);
    try {
      const result = await authRequest("account/disable", { current_password: disablePassword });
      setDisableOpen(false);
      await leaveToAuth(result.message || "Account disabled. Sign in any time to reactivate.");
    } catch (error) {
      setDisabling(false);
      toast({ title: "Could not disable account", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await authRequest("account/delete", { current_password: deletePassword, confirmation: deleteConfirmation });
      setDeleteOpen(false);
      await leaveToAuth("Account deleted. Goodbye.");
    } catch (error) {
      setDeleting(false);
      toast({ title: "Could not delete account", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    }
  };

  const otherSessions = sessions.filter((s) => !s.current);

  return (
    <div className="space-y-6">
      {/* Email */}
      <div id="settings-email" className="scroll-mt-4">
        <Card className="glass">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-5 w-5 text-brand" />
              Email address
            </CardTitle>
            <CardDescription>
              Current: <span className="font-mono text-foreground">{user?.email ?? "—"}</span>. Changing it sends a
              confirmation to the new address and signs you out everywhere — verify the link, then sign in.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleChangeEmail} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="account-new-email">New email</Label>
                  <Input
                    id="account-new-email"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="you@elsewhere.com"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="account-email-password">Current password</Label>
                  <Input
                    id="account-email-password"
                    type="password"
                    value={emailPassword}
                    onChange={(e) => setEmailPassword(e.target.value)}
                    autoComplete="current-password"
                    required
                  />
                </div>
              </div>
              <div className="flex justify-end pt-1">
                <Button type="submit" disabled={savingEmail || !newEmail.trim() || !emailPassword}>
                  {savingEmail ? "Sending confirmation…" : "Change email"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      {/* Password (moved from Privacy & Security) */}
      <div id="settings-password" className="scroll-mt-4">
        <PasswordSettings />
      </div>

      {/* Active sessions */}
      <div id="settings-sessions" className="scroll-mt-4">
        <Card className="glass">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MonitorSmartphone className="h-5 w-5 text-brand" />
              Active sessions
            </CardTitle>
            <CardDescription>Devices currently signed in to your account. Revoke anything you don&apos;t recognize.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {sessionsLoading ? (
              <p className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading sessions…
              </p>
            ) : sessions.length === 0 ? (
              <p className="py-1 text-sm text-muted-foreground">No active sessions found.</p>
            ) : (
              sessions.map((session) => (
                <div key={session.id} className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 px-3 py-2.5 row-hover">
                  <MonitorSmartphone className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {session.current ? "This device" : "Another device"}
                      {session.current && (
                        <span className="ml-2 rounded-full bg-brand/[0.12] px-2 py-0.5 text-[11px] font-medium text-brand">Current</span>
                      )}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      Signed in {formatSessionDate(session.created_at)} · expires {formatSessionDate(session.expires_at)}
                    </p>
                  </div>
                  {!session.current && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={revokingId === session.id}
                      onClick={() => void revokeSession(session.id)}
                    >
                      {revokingId === session.id ? "Revoking…" : "Revoke"}
                    </Button>
                  )}
                </div>
              ))
            )}
            {otherSessions.length > 0 && (
              <div className="flex justify-end pt-1">
                <Button variant="outline" size="sm" disabled={revokingOthers} onClick={() => void revokeOthers()}>
                  {revokingOthers ? "Revoking…" : "Sign out all other devices"}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Danger zone */}
      <Card className="glass border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <TriangleAlert className="h-5 w-5" />
            Danger zone
          </CardTitle>
          <CardDescription>Irreversible or access-ending actions. Read carefully before continuing.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Disable account</p>
              <p className="text-xs text-muted-foreground">
                Ends all sessions and hides your account. Sign in with your password any time to reactivate — nothing is deleted.
              </p>
            </div>
            <Button variant="outline" onClick={() => setDisableOpen(true)}>Disable account</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 bg-white/[0.02] p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-destructive">Delete account</p>
              <p className="text-xs text-muted-foreground">
                Permanently deletes your profile, email, links, friend codes, and server memberships. Your messages stay,
                shown as “Deleted User”. This cannot be undone.
              </p>
            </div>
            <Button variant="destructive" onClick={() => setDeleteOpen(true)}>Delete account</Button>
          </div>
        </CardContent>
      </Card>

      {/* Disable confirmation */}
      <AlertDialog open={disableOpen} onOpenChange={(open) => { setDisableOpen(open); if (!open) setDisablePassword(""); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disable your account?</AlertDialogTitle>
            <AlertDialogDescription>
              You&apos;ll be signed out everywhere and your profile becomes unavailable. Signing in again with your
              password reactivates the account instantly.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="disable-password">Current password</Label>
            <Input
              id="disable-password"
              type="password"
              value={disablePassword}
              onChange={(e) => setDisablePassword(e.target.value)}
              autoComplete="current-password"
            />
          </div>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDisableOpen(false)} disabled={disabling}>Cancel</Button>
            <Button variant="destructive" onClick={() => void handleDisable()} disabled={disabling || !disablePassword}>
              {disabling ? "Disabling…" : "Disable account"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirmation */}
      <AlertDialog open={deleteOpen} onOpenChange={(open) => { setDeleteOpen(open); if (!open) { setDeletePassword(""); setDeleteConfirmation(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes your profile, email, links, friend codes, and server memberships, and signs you
              out everywhere. Your messages remain, shown as “Deleted User”. Servers you own keep existing without you.
              This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="delete-password">Current password</Label>
              <Input
                id="delete-password"
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                autoComplete="current-password"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="delete-confirmation">Type DELETE to confirm</Label>
              <Input
                id="delete-confirmation"
                value={deleteConfirmation}
                onChange={(e) => setDeleteConfirmation(e.target.value)}
                placeholder="DELETE"
                autoComplete="off"
              />
            </div>
          </div>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)} disabled={deleting}>Cancel</Button>
            <Button variant="destructive" onClick={() => void handleDelete()} disabled={deleting || !deletePassword || deleteConfirmation !== "DELETE"}>
              {deleting ? "Deleting…" : "Delete account forever"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
