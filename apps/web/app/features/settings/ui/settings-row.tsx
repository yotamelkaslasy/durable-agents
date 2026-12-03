import type { ReactNode } from "react";

import styles from "./settings-row.module.css";

export interface SettingsRowProps {
  /** The row's name; it is the control's heading, not a label for one input. */
  readonly label: string;
  readonly description?: string;
  /** A second, smaller line for a consequence the reader should know before saving. */
  readonly hint?: string;
  /** The dotted settings path this row edits; rendered on the control wrapper. */
  readonly field?: string;
  readonly children: ReactNode;
}

/** One preference: label, description and hint on the left, control at the row's end. */
export function SettingsRow({ label, description, hint, field, children }: SettingsRowProps) {
  return (
    <div className={styles.row}>
      <div className={styles.copy}>
        <h2 className={styles.label}>{label}</h2>
        {description === undefined ? null : <p className={styles.description}>{description}</p>}
        {hint === undefined ? null : <p className={styles.hint}>{hint}</p>}
      </div>
      <div className={styles.control} data-settings-field={field}>
        {children}
      </div>
    </div>
  );
}
