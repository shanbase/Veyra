import * as React from "react";
import * as AvatarPrimitive from "@radix-ui/react-avatar";

import { cn } from "@/lib/utils";
import { assignBaseAvatar } from "@/lib/avatars";

const Avatar = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Root>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Root
    ref={ref}
    className={cn("relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full", className)}
    {...props}
  />
));
Avatar.displayName = AvatarPrimitive.Root.displayName;

const AvatarImage = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Image>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Image>
>(({ className, loading = "lazy", ...props }, ref) => (
  <AvatarPrimitive.Image ref={ref} className={cn("aspect-square h-full w-full", className)} loading={loading} {...props} />
));
AvatarImage.displayName = AvatarPrimitive.Image.displayName;

const AvatarFallback = React.forwardRef<
  React.ElementRef<typeof AvatarPrimitive.Fallback>,
  React.ComponentPropsWithoutRef<typeof AvatarPrimitive.Fallback>
>(({ className, ...props }, ref) => (
  <AvatarPrimitive.Fallback
    ref={ref}
    className={cn("flex h-full w-full items-center justify-center rounded-full bg-muted", className)}
    {...props}
  />
));
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName;

/**
 * Renders the deterministically assigned base avatar for a user ID.
 * Users can't choose their avatar — it is auto-assigned from the user ID hash
 * (see assignBaseAvatar in @/lib/avatars) at signup.
 */
export function BaseAvatar(props: {
  userId: string;
  className?: string;
  size?: number;
}) {
  const { url, id } = assignBaseAvatar(props.userId);
  const dimension = props.size ?? 10;
  return (
    <Avatar className={cn("overflow-hidden", props.className)} style={{ width: dimension, height: dimension }}>
      <AvatarImage src={url} alt={`Base avatar: ${id}`} />
      <AvatarFallback />
    </Avatar>
  );
}

export { Avatar, AvatarImage, AvatarFallback };
