import { Palette } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

export interface ProfileGradient {
  enabled: boolean;
  from: string;
  to: string;
}

interface GradientCardProps {
  gradient: ProfileGradient;
  savedGradient: ProfileGradient;
  saving: boolean;
  onChange: (next: ProfileGradient) => void;
  onSave: () => void;
  onReset: () => void;
}

export function GradientCard({ gradient, savedGradient, saving, onChange, onSave, onReset }: GradientCardProps) {
  const dirty = JSON.stringify(gradient) !== JSON.stringify(savedGradient);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="h-5 w-5" />
          Profile Gradient
        </CardTitle>
        <CardDescription>
          Adds a gradient color to your profile card. Off by default.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium">Enable gradient</p>
            <p className="text-xs text-muted-foreground">
              When off, your profile uses the default background.
            </p>
          </div>
          <Switch
            checked={gradient.enabled}
            onCheckedChange={(v) => onChange({ ...gradient, enabled: v })}
          />
        </div>

        <div className={`grid grid-cols-2 gap-3 ${gradient.enabled ? "" : "opacity-50 pointer-events-none"}`}>
          <div className="space-y-2">
            <label className="text-sm font-medium">First color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={gradient.from}
                onChange={(e) => onChange({ ...gradient, from: e.target.value })}
                className="h-9 w-12 rounded border border-border bg-transparent cursor-pointer"
              />
              <Input
                value={gradient.from}
                onChange={(e) => onChange({ ...gradient, from: e.target.value })}
                className="font-mono text-xs uppercase"
                maxLength={9}
              />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">Second color</label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={gradient.to}
                onChange={(e) => onChange({ ...gradient, to: e.target.value })}
                className="h-9 w-12 rounded border border-border bg-transparent cursor-pointer"
              />
              <Input
                value={gradient.to}
                onChange={(e) => onChange({ ...gradient, to: e.target.value })}
                className="font-mono text-xs uppercase"
                maxLength={9}
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onReset} disabled={saving || !dirty}>
            Reset
          </Button>
          <Button onClick={onSave} disabled={saving || !dirty}>
            {saving ? "Saving…" : "Save gradient"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
