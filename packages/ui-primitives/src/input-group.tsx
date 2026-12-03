import clsx from "clsx";
import type * as React from "react";

import { Button, type ButtonProps } from "./button.tsx";
import { Input, Textarea } from "./input.tsx";
import styles from "./input-group.module.css";

export interface InputGroupProps extends React.ComponentProps<"div"> {
  dim?: boolean | undefined;
}

export function InputGroup({ className, dim = true, ...props }: InputGroupProps) {
  return (
    <div
      data-slot="input-group"
      role="group"
      data-dim={dim ? undefined : "none"}
      className={clsx(styles.group, className)}
      {...props}
    />
  );
}

export type InputGroupAlign = "inline-start" | "inline-end" | "block-start" | "block-end";

export interface InputGroupAddonProps extends React.ComponentProps<"div"> {
  align?: InputGroupAlign;
}

export function InputGroupAddon({
  className,
  align = "inline-start",
  onClick,
  ...props
}: InputGroupAddonProps) {
  return (
    <div
      role="group"
      data-slot="input-group-addon"
      data-align={align}
      className={clsx(styles.addon, className)}
      onClick={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        onClick?.(event);
        if ((event.target as HTMLElement).closest("button")) return;
        const field =
          event.currentTarget.parentElement?.querySelector<HTMLElement>("input, textarea");
        field?.focus();
      }}
      {...props}
    />
  );
}

export interface InputGroupButtonProps extends Omit<ButtonProps, "size" | "type"> {
  type?: "button" | "submit" | "reset";
  size?: "xs" | "sm" | "icon-xs" | "icon-sm";
}

export function InputGroupButton({
  className,
  type = "button",
  variant = "ghost",
  size = "xs",
  ...props
}: InputGroupButtonProps) {
  return (
    <Button
      type={type}
      data-size={size}
      variant={variant}
      className={clsx(styles.button, className)}
      {...props}
    />
  );
}

export function InputGroupText({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={clsx(styles.text, className)} {...props} />;
}

export function InputGroupInput({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <Input data-slot="input-group-control" className={clsx(styles.control, className)} {...props} />
  );
}

export function InputGroupTextarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <Textarea
      data-slot="input-group-control"
      className={clsx(styles.control, styles.controlTextarea, className)}
      {...props}
    />
  );
}
