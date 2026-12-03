import { Tag } from "@durable-agents/ui-primitives";

import styles from "./chat-exit-capsule.module.css";

/**
 * A failed settled command's exit code as its own capsule, after the row's summary.
 * Ported from the reference's `ExitCodeBadge`
 * (`packages/client/ui-tool/src/client/tool/components/ExitCodeBadge.tsx:8-16`): a
 * neutral `Tag` with a 4px destructive dot and the recorded code. It is not a control
 * and carries no click or focus path, so the row's trigger stays the only toggle.
 */
export function ChatExitCapsule({ label }: { label: string }) {
  return (
    <Tag tone="neutral" className={styles.badge} data-exit-capsule="">
      <span className={styles.dot} aria-hidden="true" />
      {label}
    </Tag>
  );
}
