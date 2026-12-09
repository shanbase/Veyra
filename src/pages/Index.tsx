import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { BootScreen } from "@/components/BootScreen";
import Landing from "@/pages/Landing";

export default function Index() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <BootScreen />;
  }

  // Signed-out visitors get the public landing page; signed-in users go
  // straight into the chat shell.
  if (!user) {
    return <Landing />;
  }

  // "/" is just an alias for the chat shell — redirecting (instead of
  // rendering a second chat tree) keeps ChatLayout mounted across every
  // chat route, so switching channels never remounts the whole app.
  return <Navigate to={{ pathname: "/chat", search: location.search }} replace />;
}
