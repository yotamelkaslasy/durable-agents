import clsx from "clsx";
import type * as React from "react";

import styles from "./label.module.css";

export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label data-slot="label" className={clsx(styles.label, className)} {...props} />;
}
