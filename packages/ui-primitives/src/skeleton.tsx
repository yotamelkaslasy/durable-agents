import clsx from "clsx";
import type * as React from "react";

import styles from "./skeleton.module.css";

export function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={clsx(styles.skeleton, className)}
      {...props}
    />
  );
}
