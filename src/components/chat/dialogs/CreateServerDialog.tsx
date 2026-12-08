import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import {
  Loader2, Server, ImagePlus, X, ChevronRight, ArrowLeft,
  Gamepad2, Heart, BookOpen, GraduationCap, type LucideIcon,
} from "lucide-react";
import { createServer, joinServerByCode, type ServerSummary } from "@/lib/chat/servers";
import { uploadChatMedia } from "@/lib/media/uploadChatMedia";
import { compressImageForUpload } from "@/lib/media/imageCompress";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";

interface CreateServerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (serverId: string, channelId: string | null, server?: ServerSummary) => void;
}

interface ServerTemplate {
  key: string | null;
  label: string;
  icon: LucideIcon;
  iconClassName: string;
}

const TEMPLATES: ServerTemplate[] = [
  { key: null, label: "Create My Own", icon: Server, iconClassName: "bg-emerald-500/15 text-emerald-400" },
  { key: "gaming", label: "Gaming", icon: Gamepad2, iconClassName: "bg-violet-500/15 text-violet-400" },
  { key: "friends", label: "Friends", icon: Heart, iconClassName: "bg-pink-500/15 text-pink-400" },
  { key: "study", label: "Study Group", icon: BookOpen, iconClassName: "bg-amber-500/15 text-amber-400" },
  { key: "school", label: "School Club", icon: GraduationCap, iconClassName: "bg-sky-500/15 text-sky-400" },
];

export function CreateServerDialog({ open, onOpenChange, onCreated }: CreateServerDialogProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [step, setStep] = useState<"pick" | "customize">("pick");
  const [template, setTemplate] = useState<ServerTemplate>(TEMPLATES[0]);
  const [name, setName] = useState("");
  const [iconUrl, setIconUrl] = useState<string | null>(null);
  const [iconPreview, setIconPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [joining, setJoining] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setStep("pick");
    setTemplate(TEMPLATES[0]);
    setName("");
    setIconUrl(null);
    setIconPreview(null);
    setShowJoin(false);
    setJoinCode("");
  };

  const handleIconPick = async (file: File | undefined) => {
    if (!file) return;
    setIconPreview(URL.createObjectURL(file));
    setUploading(true);
    try {
      if (!user?.id) throw new Error("Sign in to upload a server icon");
      const compressed = await compressImageForUpload(file);
      const ext = compressed.name.split(".").pop() || "webp";
      const fileName = `${user.id}/global/server-icons/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      const url = await uploadChatMedia("chat-images", fileName, compressed);
      setIconUrl(url);
    } catch (error: any) {
      toast({ title: "Icon upload failed", description: error.message, variant: "destructive" });
      setIconPreview(null);
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async () => {
    const clean = name.trim();
    if (!clean || creating) return;
    setCreating(true);
    try {
      const result = await createServer(clean, iconUrl, template.key);
      toast({ title: "Server created" });
      onOpenChange(false);
      reset();
      onCreated(result.server_id, result.channel_id, result.server as ServerSummary | undefined);
    } catch (error: any) {
      toast({ title: "Couldn't create server", description: error.message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  const handleJoin = async () => {
    const raw = joinCode.trim();
    if (!raw || joining) return;
    const match = raw.match(/\/invite\/([A-Za-z0-9_-]+)/);
    const code = (match?.[1] || raw).trim();
    setJoining(true);
    try {
      const result = await joinServerByCode(code);
      toast({ title: "Welcome to the server!" });
      onOpenChange(false);
      reset();
      navigate(
        result.channel_id
          ? `/s/${result.server_id}?ch=${result.channel_id}`
          : `/s/${result.server_id}`,
      );
    } catch (error: any) {
      toast({ title: "Couldn't join server", description: error.message, variant: "destructive" });
    } finally {
      setJoining(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) reset(); }}>
      <DialogContent className="p-0 sm:max-w-md overflow-hidden">
        {step === "pick" ? (
          <>
            <div className="px-5 pt-5">
              <DialogHeader>
                <DialogTitle className="text-center text-xl font-bold">
                  Create Your Server
                </DialogTitle>
                <DialogDescription className="text-center">
                  Your server is where you and your friends hang out. Make yours and start talking.
                </DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-2">
                {TEMPLATES.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.label}
                      type="button"
                      onClick={() => {
                        setTemplate(t);
                        setStep("customize");
                      }}
                      className="flex w-full items-center gap-3 rounded-lg bg-accent/40 px-4 py-3 text-left transition-colors hover:bg-accent"
                    >
                      <span className={cn("flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg", t.iconClassName)}>
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="flex-1 text-sm font-medium">{t.label}</span>
                      <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5 border-t border-border bg-muted/30 px-5 py-4 text-center">
              <p className="font-semibold">Have an invite already?</p>
              {showJoin ? (
                <div className="mt-3 flex gap-2">
                  <Input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void handleJoin()}
                    placeholder="Paste an invite link or code"
                    autoFocus
                  />
                  <Button type="button" onClick={() => void handleJoin()} disabled={joining || !joinCode.trim()}>
                    {joining ? <Loader2 className="h-4 w-4 animate-spin" /> : "Join"}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  className="mt-3 w-full"
                  onClick={() => setShowJoin(true)}
                >
                  Join a Server
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="px-5 pt-5">
              <DialogHeader>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="-ml-2 h-8 w-8"
                    onClick={() => setStep("pick")}
                    aria-label="Back to templates"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </Button>
                  <DialogTitle className="text-xl font-bold">{template.label}</DialogTitle>
                </div>
                <DialogDescription>
                  Give your new server a personality with a name and an icon. You can always change
                  it later — and rename, add, or remove its channels anytime.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-4">
                <div className="space-y-1.5">
                  <Label htmlFor="server-name">Server name</Label>
                  <Input
                    id="server-name"
                    placeholder={template.key ? `My ${template.label} Server` : "My Server"}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void handleCreate()}
                    maxLength={100}
                    autoFocus
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>Server icon</Label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="relative h-16 w-16 rounded-2xl bg-sidebar-accent overflow-hidden border border-border flex items-center justify-center hover:border-primary/50 transition-colors"
                    >
                      {iconPreview ? (
                        <img src={iconPreview} alt="Server icon" className="h-full w-full object-cover" />
                      ) : (
                        <ImagePlus className="h-6 w-6 text-muted-foreground" />
                      )}
                      {uploading && (
                        <div className="absolute inset-0 bg-background/60 flex items-center justify-center">
                          <Loader2 className="h-5 w-5 animate-spin" />
                        </div>
                      )}
                    </button>
                    <div className="text-xs text-muted-foreground space-y-1">
                      <p>PNG, JPG or GIF up to 50MB.</p>
                      {iconPreview && (
                        <button
                          type="button"
                          className="text-destructive hover:underline inline-flex items-center gap-1"
                          onClick={() => { setIconPreview(null); setIconUrl(null); }}
                        >
                          <X className="h-3 w-3" /> Remove
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => void handleIconPick(e.target.files?.[0])}
                  />
                </div>
              </div>
            </div>

            <DialogFooter className="border-t border-border bg-muted/30 px-5 py-3">
              <Button variant="ghost" onClick={() => setStep("pick")} disabled={creating}>
                Back
              </Button>
              <Button onClick={handleCreate} disabled={!name.trim() || creating || uploading}>
                {creating && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Create Server
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
