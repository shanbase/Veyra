import { ChatImage } from "@/components/chat/media/ChatImage";
import { useSignedChatUrl } from "@/hooks/useSignedChatUrl";
import { cn } from "@/lib/utils";

type SignedChatImageProps = React.ComponentProps<typeof ChatImage>;

/**
 * Signs a private chat-storage URL before painting, then delegates to
 * ChatImage for load/retry. While signing, renders a shimmer (never alt text).
 */
export function SignedChatImage({ src, className, placeholderClassName, alt, ...rest }: SignedChatImageProps) {
  const signed = useSignedChatUrl(src);

  if (!signed) {
    if (placeholderClassName) {
      return (
        <span
          aria-hidden="true"
          className={cn("block animate-pulse rounded-lg bg-muted/40", placeholderClassName)}
        />
      );
    }
    return (
      <span
        aria-hidden="true"
        className={cn("relative inline-block max-w-full align-top leading-none", className)}
      >
        <span className="pointer-events-none absolute inset-0 animate-pulse rounded-[inherit] bg-muted/40" />
      </span>
    );
  }

  return (
    <ChatImage
      src={signed}
      sourceUrl={src}
      className={className}
      placeholderClassName={placeholderClassName}
      alt={alt}
      {...rest}
    />
  );
}
