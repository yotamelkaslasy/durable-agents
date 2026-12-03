import clsx from "clsx";
import type { ComponentProps } from "react";

import styles from "./menu-surface.module.css";

/**
 * The one menu material. The fill and the blur ride an inner layer, so a nested menu or a fixed
 * overlay inside the content never inherits a backdrop root or a new fixed-position containing
 * block.
 */
export function MenuSurface({
  compact = false,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { compact?: boolean }) {
  return (
    <div
      {...props}
      data-slot="menu-surface"
      data-compact={compact || undefined}
      className={clsx(styles.surface, className)}
    >
      <div aria-hidden="true" className={styles.material} />
      {children}
    </div>
  );
}
