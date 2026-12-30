import { Download, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface SessionCardProps {
  /** Native shells only: show the installed binary version + update button. */
  showUpdates: boolean;
  shellVersion: string | null;
  checkingUpdates: boolean;
  onCheckUpdates: () => void;
  onSignOut: () => void;
}

export function SessionCard({ showUpdates, shellVersion, checkingUpdates, onCheckUpdates, onSignOut }: SessionCardProps) {
  return (
    <>
      {showUpdates && (
        <Card className="glass">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Download className="h-5 w-5 text-brand" />
              App updates
            </CardTitle>
            <CardDescription>
              The app only needs a new download when the native shell changes — the chat itself is always up to date.
              {shellVersion ? ` Installed version: ${shellVersion}.` : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" disabled={checkingUpdates} onClick={onCheckUpdates}>
              {checkingUpdates ? "Checking…" : "Check for updates"}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card className="glass border-destructive/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <LogOut className="h-5 w-5" />
            Sign Out
          </CardTitle>
          <CardDescription>Sign out of your account on this device</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={onSignOut}>
            Sign Out
          </Button>
        </CardContent>
      </Card>
    </>
  );
}
