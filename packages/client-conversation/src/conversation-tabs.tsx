import {
  useActiveConversationTarget,
  useConversationTargets,
  useSelectConversationTarget,
} from "./context.tsx";
import styles from "./conversation-tabs.module.css";

/**
 * The conversation header's target strip. Rendered only when there is a real choice: one
 * registered target is no choice, and the strip's own floor is two tabs.
 */
export function ConversationTabs() {
  const targets = useConversationTargets();
  const active = useActiveConversationTarget();
  const select = useSelectConversationTarget();
  if (targets.length < 2) return null;

  return (
    <div role="tablist" data-chat-view-tabs="" className={styles.tabs}>
      {targets.map((target) => (
        <button
          key={target.id}
          type="button"
          role="tab"
          aria-selected={target.id === active?.id}
          className={target.id === active?.id ? `${styles.tab} ${styles.tabActive}` : styles.tab}
          onClick={() => select(target.id)}
        >
          {target.label}
        </button>
      ))}
    </div>
  );
}
