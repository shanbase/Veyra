import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import Chat from "./Chat";
import UsernameSetupGate from "@/components/UsernameSetupGate";
import { BootScreen } from "@/components/BootScreen";

export default function Index() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();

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

  return (
    <>
      <UsernameSetupGate />
      <Chat />
    </>
  );
}
