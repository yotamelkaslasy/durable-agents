import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import clsx from "clsx";
import type * as React from "react";

import { Button, type ButtonProps } from "./button.tsx";
import styles from "./alert-dialog.module.css";

export function AlertDialog({ ...props }: AlertDialogPrimitive.Root.Props) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />;
}

export function AlertDialogTrigger({ ...props }: AlertDialogPrimitive.Trigger.Props) {
  return <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
}

export function AlertDialogPortal({ ...props }: AlertDialogPrimitive.Portal.Props) {
  return <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />;
}

export function AlertDialogOverlay({ className, ...props }: AlertDialogPrimitive.Backdrop.Props) {
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      className={clsx(styles.overlay, className)}
      {...props}
    />
  );
}

export interface AlertDialogContentProps extends AlertDialogPrimitive.Popup.Props {
  size?: "default" | "sm";
  /**
   * Where the popup's own padding lives. `content` (the default) pads the popup;
   * `first-child` moves that same padding onto the popup's first child and drops
   * the footer's negative margins, so a footer strip reaches the popup's edges
   * instead of floating inset. The outer box does not change — the padding is
   * only relocated. Use it only when the children are a header followed by a
   * footer with nothing in between, because only the first child is padded.
   */
  padding?: "content" | "first-child";
}

export function AlertDialogContent({
  className,
  size = "default",
  padding = "content",
  ...props
}: AlertDialogContentProps) {
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        data-size={size}
        data-padding={padding}
        className={clsx(styles.content, className)}
        {...props}
      />
    </AlertDialogPortal>
  );
}

export function AlertDialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="alert-dialog-header" className={clsx(styles.header, className)} {...props} />
  );
}

export function AlertDialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="alert-dialog-footer" className={clsx(styles.footer, className)} {...props} />
  );
}

export function AlertDialogMedia({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="alert-dialog-media" className={clsx(styles.media, className)} {...props} />
  );
}

export function AlertDialogTitle({ className, ...props }: AlertDialogPrimitive.Title.Props) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={clsx(styles.title, className)}
      {...props}
    />
  );
}

export function AlertDialogDescription({
  className,
  ...props
}: AlertDialogPrimitive.Description.Props) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={clsx(styles.description, className)}
      {...props}
    />
  );
}

export function AlertDialogAction({ className, ...props }: React.ComponentProps<typeof Button>) {
  return <Button data-slot="alert-dialog-action" className={className} {...props} />;
}

export type AlertDialogCancelProps = AlertDialogPrimitive.Close.Props &
  Pick<ButtonProps, "variant" | "size">;

export function AlertDialogCancel({
  className,
  variant = "outline",
  size = "default",
  ...props
}: AlertDialogCancelProps) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      className={className}
      render={<Button variant={variant} size={size} />}
      {...props}
    />
  );
}
