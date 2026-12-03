import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import clsx from "clsx";
import type * as React from "react";

import { Button } from "./button.tsx";
import styles from "./dialog.module.css";
import { IconCloseRegular } from "./icons/index.ts";

export function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

export function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

export function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

export function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

export function DialogOverlay({ className, ...props }: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={clsx(styles.overlay, className)}
      {...props}
    />
  );
}

/**
 * `closeLabel` is required whenever the built-in close button renders: an
 * icon-only control must be named, and the name is product copy the primitive
 * will not invent.
 */
export type DialogCloseButtonProps =
  | { showCloseButton?: true; closeLabel: string }
  | { showCloseButton: false; closeLabel?: string };

export type DialogContentProps = DialogPrimitive.Popup.Props & DialogCloseButtonProps;

export function DialogContent({
  className,
  children,
  showCloseButton = true,
  closeLabel,
  ...props
}: DialogContentProps) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={clsx(styles.content, className)}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={<Button variant="ghost" className={styles.close} size="icon-sm" />}
          >
            <IconCloseRegular />
            <span className="daSrOnly">{closeLabel}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

export function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-header" className={clsx(styles.header, className)} {...props} />;
}

export type DialogFooterProps = React.ComponentProps<"div"> &
  (
    | { showCloseButton?: true; closeLabel: string }
    | { showCloseButton?: false; closeLabel?: string }
  );

export function DialogFooter({
  className,
  showCloseButton = false,
  closeLabel,
  children,
  ...props
}: DialogFooterProps) {
  return (
    <div data-slot="dialog-footer" className={clsx(styles.footer, className)} {...props}>
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          {closeLabel}
        </DialogPrimitive.Close>
      )}
    </div>
  );
}

export function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={clsx(styles.title, className)}
      {...props}
    />
  );
}

export function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={clsx(styles.description, className)}
      {...props}
    />
  );
}
