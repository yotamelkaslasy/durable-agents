import { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import clsx from "clsx";

import styles from "./toggle.module.css";

type ToggleVariant = "default" | "outline";
type ToggleSize = "default" | "sm" | "lg";

export interface ToggleProps extends TogglePrimitive.Props {
  variant?: ToggleVariant;
  size?: ToggleSize;
}

/** A pressed/unpressed control. The pressed look is the `aria-pressed` state. */
export function Toggle({
  className,
  variant = "default",
  size = "default",
  ...props
}: ToggleProps) {
  return (
    <TogglePrimitive
      data-slot="toggle"
      data-variant={variant}
      data-size={size}
      className={clsx(styles.toggle, className)}
      {...props}
    />
  );
}
