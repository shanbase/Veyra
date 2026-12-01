import { AtSign } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface UsernameCardProps {
  username: string;
  currentUsername: string;
  saving: boolean;
  /** Formatted cooldown label, or null when the username can be changed now. */
  cooldownLabel: string | null;
  cooldownHint: string;
  onUsernameChange: (value: string) => void;
  onSave: () => void;
}

export function UsernameCard({ username, currentUsername, saving, cooldownLabel, cooldownHint, onUsernameChange, onSave }: UsernameCardProps) {
  const dirty = !!username.trim() && username !== currentUsername;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <AtSign className="h-5 w-5" />
          Username
        </CardTitle>
        <CardDescription>
          Changing your username will update how you appear in all conversations
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="flex gap-3">
          <Input
            value={username}
            onChange={(e) => onUsernameChange(e.target.value)}
            placeholder="Enter new username"
            className="flex-1"
          />
          <Button onClick={onSave} disabled={saving || !dirty || !!cooldownLabel}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
        {cooldownLabel ? (
          <p className="text-xs text-amber-500">
            You can change your username again in {cooldownLabel}.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{cooldownHint}</p>
        )}
      </CardContent>
    </Card>
  );
}
