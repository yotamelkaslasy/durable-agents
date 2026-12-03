import { useId, useState, type KeyboardEvent } from "react";
import type { ApprovalRequestView } from "@durable-agents/contracts";
import { Button, Kbd, StateDot } from "@durable-agents/ui-primitives";

import styles from "./chat-approval-card.module.css";

type ChatApprovalCardProps = {
  /** The single request this run is waiting on (`SessionView.approval`). */
  approval: ApprovalRequestView;
  /** A live run that cannot be resolved yet, or a card whose caller holds no handlers. */
  disabled?: boolean;
  /** `session.approve`; the card never resolves its own request. */
  onApprove?: ((requestId: string) => void | Promise<void>) | undefined;
  /** `session.deny`; this host records no denial words on the approval path. */
  onDeny?: ((requestId: string) => void | Promise<void>) | undefined;
};

/**
 * The tool-call approval card, ported from the reference's `chat-tool-approval.tsx`
 * for the one-request wire this host has:
 *
 * - The heading is always `Needs approval`: `SessionView.approval` carries a single
 *   request, so the reference's `{n} to approve` batch language has no fact here.
 *   The same absence removes Approve all / Deny all, the orphaned and expired
 *   notices (no run-end or expiry fact exists on the wire) and any approval detail
 *   beyond the host-written `summary`.
 * - `Enter` approves and `Escape` denies while the card owns the keyboard; the hint
 *   renders only while those keys can answer, exactly as the reference gates it.
 */
export function ChatApprovalCard({
  approval,
  disabled = false,
  onApprove,
  onDeny,
}: ChatApprovalCardProps) {
  const hintId = useId();
  const [busy, setBusy] = useState(false);

  const canAnswer = !disabled && onApprove !== undefined && onDeny !== undefined;
  const inFlight = busy;
  const shortcutsOn = canAnswer && !inFlight;

  const decide = (approved: boolean) => {
    if (!canAnswer || busy) return;
    setBusy(true);
    void (async () => {
      try {
        await (approved ? onApprove?.(approval.id) : onDeny?.(approval.id));
      } catch {
        // The caller reports the refusal; the card only has to stay answerable.
      } finally {
        setBusy(false);
      }
    })();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (event.key !== "Enter" && event.key !== "Escape") return;
    // A focused control answers its own Enter; Escape stays a card-level decline.
    const target = event.target instanceof Element ? event.target : null;
    if (
      event.key === "Enter" &&
      target?.closest("button, a[href], input, textarea, select") != null
    ) {
      return;
    }
    if (!canAnswer || inFlight) return;
    event.preventDefault();
    decide(event.key === "Enter");
  };

  return (
    <div
      data-chat-approval-card=""
      className={styles.card}
      role="group"
      tabIndex={0}
      aria-label="Pending tool approvals"
      aria-busy={inFlight || undefined}
      {...(shortcutsOn ? { "aria-describedby": hintId } : {})}
      onKeyDown={onKeyDown}
    >
      <div className={styles.cardCopy}>
        <span className={styles.cardHeading}>
          <StateDot state={inFlight ? "ongoing" : "warning"} />
          <span className={styles.heading}>Needs approval</span>
        </span>
        {shortcutsOn ? (
          <span className={styles.shortcutHint} id={hintId}>
            <Kbd>Enter</Kbd> approves · <Kbd>Escape</Kbd> denies
          </span>
        ) : null}
      </div>
      <p className={styles.detail}>
        <span className={styles.toolName}>{approval.toolName}</span>
        <span className={styles.summary}>{approval.summary}</span>
      </p>
      <div className={styles.actions}>
        <Button
          type="button"
          size="sm"
          disabled={!canAnswer || inFlight}
          {...(shortcutsOn ? { "aria-keyshortcuts": "Enter" } : {})}
          onClick={() => decide(true)}
        >
          Approve
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!canAnswer || inFlight}
          {...(shortcutsOn ? { "aria-keyshortcuts": "Escape" } : {})}
          onClick={() => decide(false)}
        >
          Deny
        </Button>
      </div>
    </div>
  );
}
