import type { HTMLAttributes, ReactNode } from "react";
import clsx from "clsx";

import styles from "./tag.module.css";

export type TagTone =
  | "outline"
  | "solid"
  | "neutral"
  | "quiet"
  | "success"
  | "info"
  | "warning"
  | "danger";

export function Tag({
  tone = "outline",
  className,
  children,
  ...rest
}: {
  tone?: TagTone;
  className?: string | undefined;
  children?: ReactNode;
} & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={clsx(styles.tag, className)} data-tone={tone} {...rest}>
      {children}
    </span>
  );
}
