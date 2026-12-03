import { Select as SelectPrimitive } from "@base-ui/react/select";
import clsx from "clsx";
import type * as React from "react";

import { IconCheckRegular, IconChevronDownRegular, IconChevronUpRegular } from "./icons/index.ts";
import styles from "./select.module.css";

export const Select = SelectPrimitive.Root;

export interface SelectTriggerProps extends SelectPrimitive.Trigger.Props {
  size?: "sm" | "default";
}

export function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectTriggerProps) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={clsx(styles.trigger, className)}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon render={<IconChevronDownRegular className={styles.chevron} />} />
    </SelectPrimitive.Trigger>
  );
}

export interface SelectContentProps
  extends
    SelectPrimitive.Popup.Props,
    Pick<
      SelectPrimitive.Positioner.Props,
      "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
    > {}

export function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = true,
  ...props
}: SelectContentProps) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        alignItemWithTrigger={alignItemWithTrigger}
        className={styles.positioner}
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-align-trigger={alignItemWithTrigger || undefined}
          className={clsx(styles.content, className)}
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List>{children}</SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({ className, children, ...props }: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={clsx(styles.item, className)}
      {...props}
    >
      <SelectPrimitive.ItemText className={styles.itemText}>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator render={<span className={styles.itemIndicator} />}>
        <IconCheckRegular className={styles.check} />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={clsx(styles.scrollButton, styles.scrollUp, className)}
      {...props}
    >
      <IconChevronUpRegular className={styles.scrollIcon} />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={clsx(styles.scrollButton, styles.scrollDown, className)}
      {...props}
    >
      <IconChevronDownRegular className={styles.scrollIcon} />
    </SelectPrimitive.ScrollDownArrow>
  );
}
