import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

// Branded splash shown while critical assets (fonts, first paint) initialize.
// Keeps a minimum visible time so it never flashes for fast loads.
const MIN_VISIBLE_MS = 450;

export function BootScreen() {
  return (
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-background"
      role="status"
      aria-label="Loading Veyra"
    >
      <div className="flex flex-col items-center gap-4">
        <div className="relative">
          <div className="h-14 w-14 rounded-2xl bg-primary/15 ring-1 ring-primary/30 grid place-items-center">
            <span className="text-2xl font-bold text-primary">V</span>
          </div>
          <span className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-primary animate-ping" />
        </div>
        <p className="text-sm font-medium text-muted-foreground tracking-wide">
          Veyra
        </p>
        <div className="h-1 w-24 overflow-hidden rounded-full bg-muted">
          <div className="h-full w-1/3 animate-[boot-bar_1.1s_ease-in-out_infinite] rounded-full bg-primary" />
        </div>
      </div>
      <style>{`@keyframes boot-bar { 0% { transform: translateX(-100%);} 100% { transform: translateX(400%);} }`}</style>
    </div>
  );
}

// Gate that holds BootScreen until fonts are ready and the minimum brand
// moment has elapsed, then renders children. Mount once near the root.
export function BootGate({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const started = Date.now();
    const finish = () => {
      if (cancelled) return;
      const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - started));
      window.setTimeout(() => !cancelled && setReady(true), wait);
    };
    if (document.fonts?.ready) {
      void document.fonts.ready.then(finish).catch(finish);
    } else {
      finish();
    }
    // Safety net: never hold the app hostage on a stalled font load.
    const failsafe = window.setTimeout(finish, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(failsafe);
    };
  }, []);

  return (
    <>
      {!ready && <BootScreen />}
      <div className={cn(ready ? "contents" : "hidden")}>{children}</div>
    </>
  );
}
