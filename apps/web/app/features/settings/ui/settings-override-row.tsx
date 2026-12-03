import type { ReactNode } from "react";
import { Badge, Button } from "@durable-agents/ui-primitives";

import styles from "./settings-override-row.module.css";

export interface SettingsOverrideRowProps {
  /** The row's name; it is the control's heading, not a label for one input. */
  readonly label: string;
  readonly description?: string;
  /** A second, smaller line for a consequence the reader should know before saving. */
  readonly hint?: string;
  /** The dotted settings path this row edits; rendered on the control wrapper. */
  readonly field?: string;
  /** Whether the compared value differs from the default: show the badge and reset. */
  readonly overridden: boolean;
  /** Write the default value back; rendered only when `overridden`. */
  readonly onReset?: () => void;
  /** Disables the reset button while a reset is crossing the wire. */
  readonly resetPending?: boolean;
  readonly children: ReactNode;
}

/**
 * One preference with the staged-form override affordance: an "Overridden" badge
 * beside the label when the caller's value differs from the default, and a
 * "Reset to default" action. The default and the comparison are the caller's (from
 * `hostSettingsDefaults`): a page may compare the stored view and reset over the wire,
 * or compare its draft and reset the draft; the row only reports and forwards.
 */
export function SettingsOverrideRow({
  label,
  description,
  hint,
  field,
  overridden,
  onReset,
  resetPending = false,
  children,
}: SettingsOverrideRowProps) {
  return (
    <div className={styles.row}>
      <div className={styles.copy}>
        <div className={styles.labelLine}>
          <h2 className={styles.label}>{label}</h2>
          {overridden ? <Badge variant="secondary">Overridden</Badge> : null}
        </div>
        {description === undefined ? null : <p className={styles.description}>{description}</p>}
        {hint === undefined ? null : <p className={styles.hint}>{hint}</p>}
      </div>
      <div className={styles.control} data-settings-field={field}>
        {children}
        {overridden && onReset !== undefined ? (
          <Button type="button" variant="link" size="sm" onClick={onReset} disabled={resetPending}>
            Reset to default
          </Button>
        ) : null}
      </div>
    </div>
  );
}
