import clsx from "clsx";

import { IconLoadingRegular } from "./icons/index.ts";
import styles from "./spinner.module.css";

export interface SpinnerProps {
  label?: string;
  className?: string | undefined;
  "aria-hidden"?: boolean | undefined;
}

export function Spinner({ className, label, "aria-hidden": ariaHidden }: SpinnerProps) {
  return (
    <span
      data-slot="spinner"
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={ariaHidden ?? (label ? undefined : true)}
      className={styles.wrapper}
    >
      <IconLoadingRegular className={clsx(styles.spinner, className)} />
    </span>
  );
}
