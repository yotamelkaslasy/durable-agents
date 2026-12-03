import clsx from "clsx";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import styles from "./pill.module.css";

export interface PillProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  className?: string | undefined;
  children?: ReactNode;
}

/**
 * A capsule chip at the 24px text-line size: a button when it takes an `onClick` (a view switcher,
 * a filter) and a static span otherwise (a read-only status). `data-active` carries the selected
 * state to the sheet, so the style never depends on which element was chosen.
 */
export function Pill({ active = false, className, children, onClick, ...rest }: PillProps) {
  if (!onClick) {
    return (
      <span
        data-slot="pill"
        data-active={active || undefined}
        className={clsx(styles.pill, className)}
      >
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      data-slot="pill"
      data-active={active || undefined}
      className={clsx(styles.pill, styles.interactive, className)}
      onClick={onClick}
      {...rest}
    >
      {children}
    </button>
  );
}
