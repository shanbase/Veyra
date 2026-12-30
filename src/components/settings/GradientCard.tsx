import { Palette } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { UnsavedChangesBar } from "@/components/UnsavedChangesBar";

export interface ProfileGradient {
  enabled: boolean;
  from: string;
  to: string;
  /** Gradient direction in degrees (CSS linear-gradient angle). Default 0 = upward. */
  angle?: number;
}

const GRADIENT_PRESETS = [
  { label: "Sunset", from: "#FF8A00", to: "#FF2E93" },
  { label: "Ocean", from: "#00B0F0", to: "#2EE6C8" },
  { label: "Grape", from: "#A55EEA", to: "#FF2E93" },
  { label: "Forest", from: "#7AC70C", to: "#2EE6C8" },
  { label: "Candy", from: "#FF9DE2", to: "#8A7CFF" },
  { label: "Midnight", from: "#232946", to: "#121212" },
  { label: "Peach", from: "#FFD6A5", to: "#FF8FA3" },
  { label: "Mono", from: "#3A3A3A", to: "#111111" },
];

const ANGLE_OPTIONS = [
  { value: 0, label: "↑", title: "Up" },
  { value: 45, label: "↗", title: "Up-right" },
  { value: 90, label: "→", title: "Right" },
  { value: 135, label: "↘", title: "Down-right" },
  { value: 180, label: "↓", title: "Down" },
  { value: 225, label: "↙", title: "Down-left" },
  { value: 270, label: "←", title: "Left" },
  { value: 315, label: "↖", title: "Up-left" },
];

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
  const angle = gradient.angle ?? 0;

  return (
    <>
    <Card className="glass flex h-full flex-col">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="h-5 w-5 text-brand" />
          Profile Gradient
        </CardTitle>
        <CardDescription>
          Adds a gradient color to your profile card. Off by default.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col space-y-4">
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

        <div className="space-y-2">
          <p className="text-sm font-medium">Presets</p>
          <div className="flex flex-wrap gap-1.5">
            {GRADIENT_PRESETS.map((preset) => {
              const active =
                gradient.enabled && gradient.from === preset.from && gradient.to === preset.to;
              return (
                <button
                  key={preset.label}
                  type="button"
                  title={preset.label}
                  aria-label={`Gradient preset ${preset.label}`}
                  onClick={() => onChange({ ...gradient, enabled: true, from: preset.from, to: preset.to })}
                  className={`h-10 w-14 rounded-lg transition-all hover:scale-[1.04] ${
                    active ? "ring-2 ring-brand ring-offset-2 ring-offset-background" : ""
                  }`}
                  style={{ background: `linear-gradient(135deg, ${preset.from}, ${preset.to})` }}
                />
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">Direction</p>
          <div className="flex flex-wrap gap-1.5">
            {ANGLE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                title={option.title}
                aria-label={`Gradient direction ${option.title}`}
                aria-pressed={angle === option.value}
                onClick={() => onChange({ ...gradient, angle: option.value })}
                className={`flex h-9 w-9 items-center justify-center rounded-lg text-base transition-colors ${
                  angle === option.value
                    ? "bg-brand text-brand-foreground"
                    : "bg-white/[0.03] hover:bg-white/[0.06]"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className={`mt-auto grid grid-cols-2 gap-3 ${gradient.enabled ? "" : "opacity-50 pointer-events-none"}`}>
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

      </CardContent>
    </Card>
    <UnsavedChangesBar visible={dirty} saving={saving} onSave={onSave} onReset={onReset} />
    </>
  );
}
