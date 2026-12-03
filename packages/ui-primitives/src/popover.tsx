import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import clsx from "clsx";
import type * as React from "react";

import styles from "./popover.module.css";

export function Popover({ ...props }: PopoverPrimitive.Root.Props) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

export function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

/** Bare portal for consumers that bring their own card (the option popup does). */
export function PopoverPortal({ ...props }: PopoverPrimitive.Portal.Props) {
  return <PopoverPrimitive.Portal {...props} />;
}

/** Bare popup, no surface: pair with `PopoverPositioner`/`PopoverPortal` when a sheet owns the card. */
export function PopoverPopup({ ...props }: PopoverPrimitive.Popup.Props) {
  return <PopoverPrimitive.Popup data-slot="popover-popup" {...props} />;
}

/** Positioner with the popover rung. The option popup supplies its own card. */
export function PopoverPositioner({ className, ...props }: PopoverPrimitive.Positioner.Props) {
  return (
    <PopoverPrimitive.Positioner
      data-slot="popover-positioner"
      className={clsx(styles.positioner, className)}
      {...props}
    />
  );
}

export interface PopoverContentProps
  extends
    PopoverPrimitive.Popup.Props,
    Pick<PopoverPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset"> {}

/**
 * Portal + positioner + the shared popover material: frosted menu surface, elevation ring,
 * and the enter/exit slide-scale animation. Sheets override layout, not surface.
 */
export function PopoverContent({
  className,
  align = "center",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  ...props
}: PopoverContentProps) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        data-slot="popover-positioner"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className={styles.positioner}
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={clsx(styles.content, className)}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="popover-header" className={clsx(styles.header, className)} {...props} />;
}

export function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return (
    <PopoverPrimitive.Title
      data-slot="popover-title"
      className={clsx(styles.title, className)}
      {...props}
    />
  );
}

export function PopoverDescription({ className, ...props }: PopoverPrimitive.Description.Props) {
  return (
    <PopoverPrimitive.Description
      data-slot="popover-description"
      className={clsx(styles.description, className)}
      {...props}
    />
  );
}
