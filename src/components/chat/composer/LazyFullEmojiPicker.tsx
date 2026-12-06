import { lazy, Suspense } from "react";

const ExpressionPickerModule = lazy(() =>
  import("@/components/chat/composer/ExpressionPicker").then((m) => ({ default: m.ExpressionPicker })),
);

export function LazyExpressionPicker({
  onSelectEmoji,
  onSelectSticker,
  mode = "composer",
}: {
  onSelectEmoji: (emoji: string) => void;
  onSelectSticker?: (sticker: any) => void;
  mode?: "composer" | "reaction";
}) {
  return (
    <Suspense fallback={<div className="p-3 text-sm text-muted-foreground">Loading emoji…</div>}>
      <ExpressionPickerModule onSelectEmoji={onSelectEmoji} onSelectSticker={onSelectSticker} mode={mode} />
    </Suspense>
  );
}

// Back-compat for the existing reaction popovers.
export function LazyFullEmojiPicker({ onSelect }: { onSelect: (emoji: string) => void }) {
  return <LazyExpressionPicker mode="reaction" onSelectEmoji={onSelect} />;
}
