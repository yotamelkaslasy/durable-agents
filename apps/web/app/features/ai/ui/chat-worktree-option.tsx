import { useId } from "react";
import type { SessionView } from "@durable-agents/contracts";
import type { WorktreeOffer } from "../hooks/use-session-worktree.ts";
import styles from "./chat-worktree-option.module.css";

const CHECKOUT_TITLE =
  "Create this session's branch and checkout when you send the first message. This checkout is kept until you remove it with git worktree remove and git branch -D.";

/** The hero's branch fact and first-send intent; it performs no host operation. */
export function ChatWorktreeOption({
  git,
  offer,
  checked,
  onCheckedChange,
}: {
  readonly git: SessionView["git"];
  readonly offer: WorktreeOffer;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  if (offer.kind === "absent") return null;
  const label = git?.head === "detached" ? "Detached HEAD" : git?.branch;
  const title =
    git?.head === "detached"
      ? "HEAD is detached"
      : git?.head === "unborn"
        ? "This branch has no commit yet"
        : label === undefined
          ? undefined
          : `Current branch: ${label}`;
  const disabled = offer.kind === "disabled";
  const reasonId = `${id}-reason`;
  return (
    <div className={styles.offer} data-worktree-offer={offer.kind} data-worktree-checked={checked}>
      <div className={styles.controls}>
        {label === undefined ? null : (
          <span className={styles.branch} title={title}>
            {label}
          </span>
        )}
        <label className={styles.option} htmlFor={id} title={CHECKOUT_TITLE}>
          <input
            id={id}
            name="new-worktree"
            type="checkbox"
            title={CHECKOUT_TITLE}
            checked={checked}
            disabled={disabled}
            aria-describedby={disabled ? reasonId : undefined}
            onChange={(event) => onCheckedChange(event.currentTarget.checked)}
          />
          New worktree
        </label>
      </div>
      {offer.kind === "disabled" ? (
        <span id={reasonId} className={styles.reason}>
          {offer.reason}
        </span>
      ) : null}
    </div>
  );
}
