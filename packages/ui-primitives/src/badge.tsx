import clsx from "clsx";
import type * as React from "react";

import styles from "./badge.module.css";

export type BadgeVariant =
  | "default"
  | "secondary"
  | "destructive"
  | "success"
  | "outline"
  | "ghost"
  | "link";

export interface BadgeProps extends React.ComponentProps<"span"> {
  variant?: BadgeVariant;
}

/**
 * A status chip. A plain span keeps the primitive small: the chip is a label,
 * and a caller that needs it to act like a link wraps it. The variant is a
 * `data-variant` selector the stylesheet owns.
 */
export function Badge({ className, variant = "default", ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={clsx(styles.badge, className)}
      {...props}
    />
  );
}
