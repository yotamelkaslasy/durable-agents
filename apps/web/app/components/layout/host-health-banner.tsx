import { useState } from "react";
import type {
  HostFailureCode,
  HostHealthView,
  HostRecoveryResult,
} from "@durable-agents/contracts";
import { Button } from "@durable-agents/ui-primitives";

import styles from "./host-health-banner.module.css";

const SAFETY_WARNING =
  "Tools may have changed files or external systems before the failure. Recovery will stop unfinished work, not repeat it.";

function failureCopy(code: HostFailureCode): string {
  switch (code) {
    case "SESSION_JOURNAL_APPEND_FAILED":
    case "SESSION_JOURNAL_SYNC_FAILED":
    case "SESSION_JOURNAL_RECOVERY_FAILED":
      return "Storage is unavailable. New conversation actions are blocked. Previous tools may still be stopping. Last received views may be stale.";
    case "HOST_RECOVERY_OPEN_FAILED":
      return "Recovery could not open the backend runtime. New conversation actions are blocked. Last received views may be stale.";
    case "HOST_UNCLEAN_SHUTDOWN":
      return "The backend did not shut down cleanly. New conversation actions are blocked until recovery stops unfinished work. Previous tool effects may be uncertain. Last received views may be stale.";
    case "HOST_RECOVERY_DRAIN_FAILED":
      return "Recovery could not finish stopping previous work. Restart the backend before trying again.";
    case "HOST_RECOVERY_CLEANUP_INCOMPLETE":
      return "Recovery could not finish closing the previous runtime. Restart the backend before trying again.";
    case "HOST_RUNTIME_FAILED":
      return "The runtime failed for an unknown reason. New conversation actions are blocked. Previous tools may still be stopping. Restart the backend before trying again. Last received views may be stale.";
    default: {
      const exhaustive: never = code;
      return exhaustive;
    }
  }
}

/** The shell's process-health surface: no runtime grant or browser global is needed to paint it. */
export function HostHealthBanner({
  health,
  onRecover,
}: {
  readonly health: HostHealthView | null;
  readonly onRecover: () => Promise<HostRecoveryResult>;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (health === null || health.kind === "ready") return null;
  if (health.kind === "closing") {
    return (
      <aside className={styles.banner} role="status">
        The backend is closing. New conversation actions are blocked.
      </aside>
    );
  }
  const recoverable = health.kind === "unavailable" && health.recoveryAllowed;
  async function recover() {
    if (pending || !recoverable) return;
    setPending(true);
    setError(null);
    try {
      const result = await onRecover();
      if (result.kind === "refused") setError(result.diagnostic);
      else if (result.kind === "settled" && result.outcome.kind === "failed") {
        setError(result.outcome.failure.diagnostic);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Recovery request failed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <aside className={styles.banner} role="alert" aria-label="Host health">
      <p>
        {health.kind === "recovering"
          ? "Recovering interrupted work…"
          : failureCopy(health.failure.code)}
      </p>
      <p className={styles.diagnostic}>
        {health.failure.code}: {health.failure.diagnostic}
      </p>
      <p>{SAFETY_WARNING}</p>
      {recoverable ? (
        <Button type="button" variant="outline" disabled={pending} onClick={() => void recover()}>
          {health.failure.code === "HOST_UNCLEAN_SHUTDOWN"
            ? "Recover interrupted work"
            : health.failure.code === "HOST_RECOVERY_OPEN_FAILED"
              ? "Retry recovery"
              : "Recover storage"}
        </Button>
      ) : null}
      {error === null ? null : <p role="status">{error}</p>}
    </aside>
  );
}
