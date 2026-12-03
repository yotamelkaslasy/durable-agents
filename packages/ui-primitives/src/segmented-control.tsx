import type { HTMLAttributes, ReactNode } from "react";

import styles from "./segmented-control.module.css";

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

/**
 * A single-choice row of equal segments. One button per option, the pressed
 * one filled with the primary ladder. The group is a radiogroup.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  "aria-label": ariaLabel,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, "value" | "onChange"> & {
  options: readonly SegmentedControlOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={styles.root} {...rest}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          data-pressed={value === option.value ? "" : undefined}
          className={styles.segment}
          onClick={() => onValueChange(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}
