import { Button } from "@durable-agents/ui-primitives";

import styles from "./settings-save.module.css";

export interface SettingsSaveProps {
  readonly onSave: () => void;
  readonly pending?: boolean;
  /** A page's own validation refusal: Save is blocked until the draft is valid. */
  readonly disabled?: boolean;
  readonly error?: string | null;
  readonly label?: string;
}

/**
 * The section form's one write control and its own refusal line. A page shows
 * the host's words here after a refused save, so the failure never moves the
 * reader away from the draft that caused it.
 */
export function SettingsSave({
  onSave,
  pending = false,
  disabled = false,
  error = null,
  label = "Save",
}: SettingsSaveProps) {
  return (
    <div className={styles.save}>
      {error === null ? null : (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <Button type="button" onClick={onSave} disabled={pending || disabled}>
        {pending ? "Saving…" : label}
      </Button>
    </div>
  );
}
