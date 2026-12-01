import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { ThemeProvider } from "@/components/ThemeProvider";
import { AndroidUpdateCheck } from "@/components/AndroidUpdateCheck";
import { MaintenanceGate } from "@/components/MaintenanceGate";
import { BootGate } from "@/components/BootScreen";
import { Analytics } from "@vercel/analytics/react";
import { SpeedInsights } from "@vercel/speed-insights/react";

const Index = lazy(() => import("./pages/Index"));
const Auth = lazy(() => import("./pages/Auth"));
const Settings = lazy(() => import("./pages/Settings"));
const NotFound = lazy(() => import("./pages/NotFound"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Pair = lazy(() => import("./pages/Pair"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AddFriend = lazy(() => import("./pages/AddFriend"));
const ChatLayout = lazy(() => import("./components/chat/ChatLayout"));

const queryClient = new QueryClient();

function RouteLoading() {
  return (
    <div className="grid min-h-svh place-items-center bg-background" role="status" aria-label="Loading page">
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-t-primary" />
    </div>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider defaultTheme="dark">
        <AndroidUpdateCheck />
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <BootGate>
          <MaintenanceGate>
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/auth" element={<Auth />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/pair" element={<Pair />} />
              <Route path="/chat" element={<ChatLayout />} />
              <Route path="/global-chat" element={<ChatLayout />} />
              <Route path="/announcements" element={<ChatLayout />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/add-friend" element={<AddFriend />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          </MaintenanceGate>
          </BootGate>
        </BrowserRouter>
      </TooltipProvider>
    </ThemeProvider>
    <Analytics />
    <SpeedInsights />
  </QueryClientProvider>
);

export default App;
