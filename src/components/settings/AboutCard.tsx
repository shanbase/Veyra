import { User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MessageMarkdown } from "@/components/chat/messages/MessageMarkdown";
import { stripBioHeadings } from "@/lib/chat/bio";
import { UnsavedChangesBar } from "@/components/UnsavedChangesBar";

const BIO_MAX = 500;
const PRONOUNS_MAX = 30;

interface AboutCardProps {
  bio: string;
  pronouns: string;
  currentBio: string;
  currentPronouns: string;
  saving: boolean;
  showPreview: boolean;
  onBioChange: (value: string) => void;
  onPronounsChange: (value: string) => void;
  onTogglePreview: () => void;
  onSave: () => void;
}

export function AboutCard({ bio, pronouns, currentBio, currentPronouns, saving, showPreview, onBioChange, onPronounsChange, onTogglePreview, onSave }: AboutCardProps) {
  const dirty = bio !== currentBio || pronouns !== currentPronouns;
  return (
    <>
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <User className="h-5 w-5" />
          About
        </CardTitle>
        <CardDescription>
          Tell others a bit about yourself. Markdown formatting (bold, italics, links, etc.) works just like in chat.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <label className="text-sm font-medium">Pronouns</label>
          <Input
            value={pronouns}
            onChange={(e) => onPronounsChange(e.target.value.slice(0, PRONOUNS_MAX))}
            placeholder="e.g. she/her, he/him, they/them"
            maxLength={PRONOUNS_MAX}
          />
          <p className="text-xs text-muted-foreground text-right">
            {pronouns.length}/{PRONOUNS_MAX}
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium">Bio</label>
            <button
              type="button"
              onClick={onTogglePreview}
              className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {showPreview ? "Edit" : "Preview"}
            </button>
          </div>
          {showPreview ? (
            <div className="min-h-[120px] rounded-md border border-input bg-background px-3 py-2 text-sm">
              {bio.trim() ? (
                <MessageMarkdown content={stripBioHeadings(bio)} />
              ) : (
                <p className="text-muted-foreground italic">Nothing to preview yet.</p>
              )}
            </div>
          ) : (
            <Textarea
              value={bio}
              onChange={(e) => onBioChange(e.target.value.slice(0, BIO_MAX))}
              placeholder="Write something about yourself..."
              rows={5}
              maxLength={BIO_MAX}
            />
          )}
          <p
            className={`text-xs text-right ${
              bio.length >= BIO_MAX ? "text-destructive" : "text-muted-foreground"
            }`}
          >
            {bio.length}/{BIO_MAX}
          </p>
        </div>
      </CardContent>
    </Card>
    <UnsavedChangesBar
      visible={dirty}
      saving={saving}
      onSave={onSave}
      onReset={() => {
        onBioChange(currentBio);
        onPronounsChange(currentPronouns);
      }}
    />
    </>
  );
}
