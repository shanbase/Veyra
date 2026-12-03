import { useEffect, useState } from "react";

// Minimal splash shown while critical assets (fonts, first paint) initialize.
// Keeps a minimum visible time so it never flashes for fast loads.
const MIN_VISIBLE_MS = 350;

export function BootScreen() {
  return (
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-background"
      role="status"
      aria-label="Loading Veyra"
    >
      <div className="flex flex-col items-center gap-3">
        <span className="text-lg font-semibold tracking-tight">Veyra</span>
        <div className="h-0.5 w-28 overflow-hidden rounded-full bg-muted">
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
    // Safety net: never hold the splash hostage on a stalled font load.
    const failsafe = window.setTimeout(finish, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(failsafe);
    };
  }, []);

  // Children render immediately and paint under the opaque overlay, so real
  // content counts toward FCP/LCP instead of waiting on font readiness.
  return (
    <>
      {!ready && <BootScreen />}
      {children}
    </>
  );
}
