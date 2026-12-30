import { useRef, useState } from "react";
import { authRequest } from "@/lib/api/authApi";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/hooks/use-toast";
import { KeyRound, Eye, EyeOff, Mail } from "lucide-react";
import { useCooldown, formatCooldown } from "@/lib/chat/cooldown";
import HCaptcha from "@hcaptcha/react-hcaptcha";

const RESET_EMAIL_COOLDOWN_MS = 60 * 1000; // 1 minute between reset emails
const CHANGE_PASSWORD_COOLDOWN_MS = 30 * 1000; // 30s between change attempts

export default function PasswordSettings() {
  const { user } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const captchaRef = useRef<HCaptcha>(null);
  const siteKey = import.meta.env.VITE_HCAPTCHA_SITE_KEY;

  const resetCooldown = useCooldown(user ? `rl:pwreset:${user.id}` : "rl:pwreset:anon");
  const changeCooldown = useCooldown(user ? `rl:pwchange:${user.id}` : "rl:pwchange:anon");

  const handleChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;

    if (changeCooldown.remaining > 0) {
      toast({
        title: "Please wait",
        description: `You can try again in ${formatCooldown(changeCooldown.remaining)}.`,
        variant: "destructive",
      });
      return;
    }

    if (newPassword.length < 8) {
      toast({ title: "Password too short", description: "At least 8 characters.", variant: "destructive" });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ title: "Passwords don't match", variant: "destructive" });
      return;
    }
    if (newPassword === currentPassword) {
      toast({ title: "New password must be different", variant: "destructive" });
      return;
    }

    setLoading(true);
    await performUpdate();
  };

  const performUpdate = async () => {
    setLoading(true);
    try {
      await authRequest("change-password", { current_password: currentPassword, password: newPassword });
    } catch (error) {
      setLoading(false);
      changeCooldown.trigger(CHANGE_PASSWORD_COOLDOWN_MS);
      toast({ title: "Could not update password", description: error instanceof Error ? error.message : "Password update failed.", variant: "destructive" });
      return;
    }
    setLoading(false);

    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    toast({ title: "Password updated" });
  };

  const sendResetEmail = async () => {
    if (!user?.email) return;
    if (resetCooldown.remaining > 0) {
      toast({
        title: "Please wait",
        description: `You can request another reset email in ${formatCooldown(resetCooldown.remaining)}.`,
        variant: "destructive",
      });
      return;
    }
    if (siteKey && !captchaToken) {
      toast({
        title: "Captcha required",
        description: "Please complete the captcha challenge before requesting a reset email.",
        variant: "destructive",
      });
      return;
    }
    setResetting(true);
    let error: Error | null = null;
    try { await authRequest("forgot", { email: user.email, captchaToken }); }
    catch (caught) { error = caught instanceof Error ? caught : new Error("Could not send email."); }
    setResetting(false);
    captchaRef.current?.resetCaptcha();
    setCaptchaToken(null);
    if (error) {
      toast({ title: "Could not send email", description: error.message, variant: "destructive" });
      return;
    }
    resetCooldown.trigger(RESET_EMAIL_COOLDOWN_MS);
    toast({ title: "Email sent", description: `Check ${user.email} for a reset link.` });
  };

  return (
    <Card className="glass">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-brand" />
          Password
        </CardTitle>
        <CardDescription>
          Change your password by entering your current one, or have a reset link sent to your email.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <form onSubmit={handleChange} className="space-y-5">
          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="current">Current password</Label>
                <div className="relative">
                  <Input
                    id="current"
                    type={showCurrent ? "text" : "password"}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent(!showCurrent)}
                    className="absolute right-3 top-3 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="new">New password</Label>
                <div className="relative">
                  <Input
                    id="new"
                    type={showNew ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="pr-10"
                    required
                    minLength={8}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew(!showNew)}
                    className="absolute right-3 top-3 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-new">Confirm new password</Label>
                <Input
                  id="confirm-new"
                  type={showNew ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                />
              </div>
              <div className="space-y-1 pt-1">
                <Button
                  type="submit"
                  disabled={
                    loading ||
                    !currentPassword ||
                    !newPassword ||
                    !confirmPassword ||
                    changeCooldown.remaining > 0
                  }
                >
                  {loading
                    ? "Updating..."
                    : changeCooldown.remaining > 0
                    ? `Try again in ${formatCooldown(changeCooldown.remaining)}`
                    : "Update password"}
                </Button>
              </div>
            </div>
          </div>

          <div className="border-t border-white/20 pt-6">
            <p className="text-sm font-medium mb-1">Forgot your current password?</p>
            <p className="text-xs text-muted-foreground mb-3">
              We&apos;ll email a reset link to <span className="font-mono">{user?.email}</span>. You can request one
              email per minute.
            </p>
            {siteKey && (
              <div className="flex justify-start mb-3">
                <HCaptcha
                  ref={captchaRef}
                  sitekey={siteKey}
                  theme="dark"
                  onVerify={(token) => setCaptchaToken(token)}
                  onExpire={() => setCaptchaToken(null)}
                />
              </div>
            )}
            <Button
              variant="outline"
              onClick={sendResetEmail}
              disabled={resetting || resetCooldown.remaining > 0 || (!!siteKey && !captchaToken)}
              className="gap-2"
            >
              <Mail className="h-4 w-4" />
              {resetting
                ? "Sending..."
                : resetCooldown.remaining > 0
                ? `Wait ${formatCooldown(resetCooldown.remaining)}`
                : "Send password reset email"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
