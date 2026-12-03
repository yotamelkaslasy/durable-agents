import clsx from "clsx";
import type * as React from "react";

import styles from "./empty.module.css";

export function Empty({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="empty" className={clsx(styles.empty, className)} {...props} />;
}

export function EmptyHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="empty-header" className={clsx(styles.header, className)} {...props} />;
}

export interface EmptyMediaProps extends React.ComponentProps<"div"> {
  variant?: "default" | "icon";
}

export function EmptyMedia({ className, variant = "default", ...props }: EmptyMediaProps) {
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      className={clsx(styles.media, className)}
      {...props}
    />
  );
}

export function EmptyTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="empty-title" className={clsx(styles.title, className)} {...props} />;
}

export function EmptyDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <div data-slot="empty-description" className={clsx(styles.description, className)} {...props} />
  );
}

export function EmptyContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="empty-content" className={clsx(styles.content, className)} {...props} />;
}
