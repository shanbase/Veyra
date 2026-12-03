import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import App from "./App.tsx";
import "./index.css";
import { initializeNativePairCallbacks } from "@/lib/api/nativePairing";

void initializeNativePairCallbacks();
// Warm the session check without pulling the auth/supabase stack into the
// entry chunk — the dynamic import starts downloading immediately and the
// /api/auth/me request fires as soon as it resolves, overlapping route chunks.
void import("@/hooks/useAuth").then((m) => m.preloadAuth());

// Register service worker for offline caching (production only)
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .then((registration) => {
        console.log('ServiceWorker registration successful:', registration);
      })
      .catch((error) => {
        console.log('ServiceWorker registration failed:', error);
      });
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
