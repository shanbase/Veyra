import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useTheme } from "@/components/ThemeProvider";

const THEME_OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

export function AppearanceCard() {
  const { theme, setTheme } = useTheme();

  return (
    <Card className="glass">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Monitor className="h-5 w-5 text-brand" />
          Theme
        </CardTitle>
        <CardDescription>Choose your preferred color scheme</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-3">
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon;
            const active = theme === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setTheme(option.value)}
                aria-pressed={active}
                className={`flex flex-col items-stretch gap-2.5 rounded-xl border p-3 transition-all duration-200 ${
                  active
                    ? "border-brand bg-brand/[0.08] text-brand shadow-[0_0_0_1px_hsl(var(--brand)/0.2)]"
                    : "border-white/10 hover:bg-white/[0.03] hover:border-brand/40"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-12 w-full flex-col justify-end gap-1 overflow-hidden rounded-md border p-1.5 ${
                    option.value === "light"
                      ? "border-black/10 bg-zinc-100"
                      : option.value === "dark"
                        ? "border-white/10 bg-zinc-900"
                        : "border-border bg-gradient-to-r from-zinc-100 to-zinc-900"
                  }`}
                >
                  <span className={`h-1.5 w-3/4 rounded-full ${option.value === "light" ? "bg-zinc-800/70" : "bg-white/70"}`} />
                  <span className={`h-1.5 w-1/2 rounded-full ${option.value === "light" ? "bg-zinc-800/40" : "bg-white/40"}`} />
                </span>
                <span className="flex items-center justify-center gap-1.5 text-sm font-medium">
                  <Icon className="h-4 w-4" />
                  {option.label}
                </span>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
