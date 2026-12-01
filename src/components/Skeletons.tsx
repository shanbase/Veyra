import { Skeleton } from "@/components/ui/skeleton";

// Skeleton placeholders shown while conversation lists / message history
// are still loading — keeps layout stable instead of flashing empty states.

export function ConversationRowSkeleton() {
  return (
    <div className="flex items-center gap-3 p-3">
      <Skeleton className="h-10 w-10 rounded-full flex-shrink-0" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="h-3 w-1/4" />
      </div>
    </div>
  );
}

export function ConversationListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="px-2 pb-2" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <ConversationRowSkeleton key={i} />
      ))}
    </div>
  );
}

export function GroupRowSkeleton() {
  return (
    <div className="flex items-center gap-3 p-3">
      <Skeleton className="h-10 w-10 rounded-lg flex-shrink-0" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3.5 w-1/2" />
        <Skeleton className="h-3 w-1/3" />
      </div>
    </div>
  );
}

export function GroupListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="px-2" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <GroupRowSkeleton key={i} />
      ))}
    </div>
  );
}

export function MessageSkeleton({ own = false }: { own?: boolean }) {
  return (
    <div className={`flex gap-2 px-2 sm:px-3 py-1 ${own ? "justify-end" : ""}`}>
      {!own && <Skeleton className="h-8 w-8 rounded-full flex-shrink-0" />}
      <div className={`space-y-2 ${own ? "items-end" : ""}`}>
        <Skeleton className={`h-3 w-20 ${own ? "ml-auto" : ""}`} />
        <Skeleton className={`h-12 rounded-2xl ${own ? "w-48" : "w-64"}`} />
      </div>
    </div>
  );
}

export function MessageListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-1 py-2" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <MessageSkeleton key={i} own={i % 3 === 2} />
      ))}
    </div>
  );
}

export function SettingsCardSkeleton() {
  return (
    <div className="rounded-lg border border-border bg-card p-6 space-y-4">
      <div className="space-y-2">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-64" />
      </div>
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
