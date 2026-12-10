import { Component, lazy, Suspense, type ReactNode } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ThemeProvider } from "@/components/ThemeProvider";
import { AndroidUpdateCheck } from "@/components/AndroidUpdateCheck";
import { MaintenanceGate } from "@/components/MaintenanceGate";
import { BootGate, BootScreen } from "@/components/BootScreen";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { useGlobalPresence } from "@/hooks/usePresence";
import { CallProvider } from "@/components/chat/calls/CallProvider";
import { SERVERS_ENABLED } from "@/lib/chat/servers";

const Index = lazy(() => import("./pages/Index"));
const Auth = lazy(() => import("./pages/Auth"));
const Settings = lazy(() => import("./pages/Settings"));
const NotFound = lazy(() => import("./pages/NotFound"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Pair = lazy(() => import("./pages/Pair"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AddFriend = lazy(() => import("./pages/AddFriend"));
const ChatLayout = lazy(() => import("./components/chat/ChatLayout"));
const ServerSettings = lazy(() => import("./pages/ServerSettings"));
const InvitePage = lazy(() => import("./pages/Invite"));
const DiscoverPage = lazy(() => import("./pages/Discover"));
const Terms = lazy(() => import("./pages/Terms"));
const Privacy = lazy(() => import("./pages/Privacy"));

const queryClient = new QueryClient();

function RouteLoading() {
  return <BootScreen />;
}

// Keeps the user in the global-presence channel for the whole signed-in
// session. Without this, presence was tied to FriendsList mounting — mobile
// users dropped offline whenever they opened a chat, settings, or any page
// where the sidebar unmounts.
function GlobalPresenceAnchor() {
  useGlobalPresence();
  return null;
}

// First-load crashes (stale chunk hashes, mixed cached modules) are almost
// always fixed by a fresh navigation, so reload once automatically. The
// sessionStorage flag prevents reload loops: if the reloaded page crashes
// again during mount, componentDidMount never runs to clear the flag and the
// boundary falls back to a manual retry screen instead.
class CrashRecoveryBoundary extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(error: unknown) {
    let reloaded = true;
    try {
      reloaded = sessionStorage.getItem('veyra-crash-reload') === '1';
      if (!reloaded) sessionStorage.setItem('veyra-crash-reload', '1');
    } catch { /* storage unavailable — fall through to fallback UI */ }
    if (!reloaded) {
      window.location.reload();
      return;
    }
    console.error('Unrecoverable render error:', error);
  }

  componentDidMount() {
    try { sessionStorage.removeItem('veyra-crash-reload'); } catch { /* ignore */ }
  }

  render() {
    if (this.state.crashed) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-6 text-center">
          <p className="text-lg font-medium text-foreground">Something went wrong.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider defaultTheme="dark">
      <AndroidUpdateCheck />
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <CallProvider>
          <BootGate>
          <MaintenanceGate>
          <GlobalPresenceAnchor />
          <CrashRecoveryBoundary>
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/auth" element={<Auth />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/pair" element={<Pair />} />
              <Route path="/chat" element={<ChatLayout />} />
              <Route path="/friends" element={<ChatLayout />} />
              <Route path="/message-requests" element={<ChatLayout />} />
              <Route path="/global-chat" element={<ChatLayout />} />
              <Route path="/announcements" element={<ChatLayout />} />
              <Route path="/s/:serverId" element={SERVERS_ENABLED ? <ChatLayout /> : <Navigate to="/chat" replace />} />
              <Route path="/s/:serverId/settings" element={SERVERS_ENABLED ? <ServerSettings /> : <Navigate to="/chat" replace />} />
              <Route path="/invite/:code" element={SERVERS_ENABLED ? <InvitePage /> : <Navigate to="/chat" replace />} />
              <Route path="/discover" element={SERVERS_ENABLED ? <DiscoverPage /> : <Navigate to="/chat" replace />} />
              <Route path="/terms" element={<Terms />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/add-friend" element={<AddFriend />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          </CrashRecoveryBoundary>
          </MaintenanceGate>
          </BootGate>
          </CallProvider>
        </BrowserRouter>
      </TooltipProvider>
    </ThemeProvider>
    <Analytics />
    <SpeedInsights />
  </QueryClientProvider>
);

export default App;
