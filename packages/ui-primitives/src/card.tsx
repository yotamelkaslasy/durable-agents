import clsx from "clsx";
import type * as React from "react";

import styles from "./card.module.css";

export interface CardProps extends React.ComponentProps<"div"> {
  size?: "default" | "sm";
}

/**
 * A surface panel. The size is a `data-size` selector and the header/action
 * alignment keys off `data-slot` children, so no consumer passes a layout class
 * to make a card look like a card.
 */
export function Card({ className, size = "default", ...props }: CardProps) {
  return (
    <div data-slot="card" data-size={size} className={clsx(styles.card, className)} {...props} />
  );
}

export function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-header" className={clsx(styles.header, className)} {...props} />;
}

export function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-title" className={clsx(styles.title, className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="card-description" className={clsx(styles.description, className)} {...props} />
  );
}

export function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-action" className={clsx(styles.action, className)} {...props} />;
}

export function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={clsx(styles.content, className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-footer" className={clsx(styles.footer, className)} {...props} />;
}
