import { Spinner } from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import styles from "./centered-spinner.module.css";

export function CenteredSpinner({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading"
      className={cn(styles.centered, className)}
    >
      <Spinner className={styles.size6} />
    </div>
  );
}
