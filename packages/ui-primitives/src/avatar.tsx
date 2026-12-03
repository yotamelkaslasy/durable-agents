import { Avatar as AvatarPrimitive } from "@base-ui/react/avatar";
import clsx from "clsx";

import styles from "./avatar.module.css";

export interface AvatarProps extends AvatarPrimitive.Root.Props {
  size?: "default" | "sm" | "lg";
}

export function Avatar({ className, size = "default", ...props }: AvatarProps) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      data-size={size}
      className={clsx(styles.avatar, className)}
      {...props}
    />
  );
}

export function AvatarImage({ className, ...props }: AvatarPrimitive.Image.Props) {
  return (
    <AvatarPrimitive.Image
      data-slot="avatar-image"
      className={clsx(styles.image, className)}
      {...props}
    />
  );
}

export function AvatarFallback({ className, ...props }: AvatarPrimitive.Fallback.Props) {
  return (
    <AvatarPrimitive.Fallback
      data-slot="avatar-fallback"
      className={clsx(styles.fallback, className)}
      {...props}
    />
  );
}
