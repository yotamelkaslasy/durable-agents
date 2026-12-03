import clsx from "clsx";
import type * as React from "react";

import styles from "./kbd.module.css";

export function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return <kbd data-slot="kbd" className={clsx(styles.kbd, className)} {...props} />;
}

export function KbdGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="kbd-group" className={clsx(styles.group, className)} {...props} />;
}
