import { useEffect } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { BootScreen } from "@/components/BootScreen";

export default function Index() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!loading && !user) {
      navigate("/auth");
    }
  }, [user, loading, navigate]);

  if (loading) {
    return <BootScreen />;
  }

  if (!user) {
    return null;
  }

  // "/" is just an alias for the chat shell — redirecting (instead of
  // rendering a second chat tree) keeps ChatLayout mounted across every
  // chat route, so switching channels never remounts the whole app.
  return <Navigate to={{ pathname: "/chat", search: location.search }} replace />;
}
