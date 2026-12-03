import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import clsx from "clsx";

import styles from "./switch.module.css";

export interface SwitchProps extends SwitchPrimitive.Root.Props {
  size?: "sm" | "default";
}

/**
 * A boolean toggle. The track and thumb read `data-checked` / `data-unchecked`
 * and `data-size` from this root, so a caller never positions the thumb.
 */
export function Switch({ className, size = "default", ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={clsx(styles.switch, className)}
      {...props}
    >
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className={styles.thumb} />
    </SwitchPrimitive.Root>
  );
}
