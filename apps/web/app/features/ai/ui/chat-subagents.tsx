import { useMemo } from "react";
import {
  IconChevronDownRegular,
  MenuSurface,
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTrigger,
  StateDot,
} from "@durable-agents/ui-primitives";

import { useClient } from "../../../client.tsx";
import { cn } from "../../../lib/cn.ts";
import styles from "./chat-subagents.module.css";
import { countLabel, indexByParent, NO_SESSIONS, runningLabel } from "./subagent-catalog.ts";
import { useSecondClock } from "./use-second-clock.ts";
import { TreeLevel } from "./subagent-tree-level.tsx";
import { useSubagentMenu } from "./use-subagent-menu.ts";

/**
 * The session header's subagent catalog: upstream's descendant-count trigger and its tree
 * (`packages/client/ui-subagent/src/client/SubagentHeaderLineage.tsx`).
 *
 * Upstream reads a per-session `subagentCatalog` projection and loads nested catalogs only
 * when their rows expand (`ui-subagent/README.md:28` and `SubagentHeaderLineage.tsx:438-475`
 * This host already publishes every session as one roster
 * (`SessionSummary.parentId` + `origin`), so the tree is derived from
 * `useClient().sessions`: the whole descendant set is present when the menu opens,
 * and a row's expansion reveals children the roster already holds rather than reading
 * a projection.
 *
 * The catalog predicates are `subagent-catalog.ts`, the tree row is
 * `subagent-tree-level.tsx`, and the menu state and handlers are `use-subagent-menu.ts`.
 */

/** Upstream `tree.aria`: the portalled tree's accessible name. */
const TREE_LABEL = "Subagent sessions";

export type ChatSubagentsProps = {
  /** The session whose direct subagent children the trigger counts and lists. */
  readonly sessionId: string | undefined;
  /** The header's own trigger gap/padding give, as the jobs popover's does. */
  readonly className?: string | undefined;
};

/**
 * The header's subagent catalog control: a descendant-count trigger that opens the
 * child-conversation tree.
 *
 * Absent when the session has no subagent children. A click opens the menu, as the jobs
 * popover's trigger does; hovering never opens or closes it. Escape closes and returns
 * focus to the trigger, and a row click navigates to that child's chat route.
 *
 * Named deviations from upstream: the menu is placed by the local base-ui popover positioner
 * (side bottom, 5px offset, 12px collision padding) rather than `useAnchoredPosition`;
 * there is no mode column and no right-sidebar arrow, because this host records no per-child
 * mode and has no addressed sidebar chat; the metrics column stacks the ledger token total
 * above the roster's own span; and an untitled child reads this app's `New session` copy
 * rather than upstream's session-id fallback (`session-label.ts` owns that rule).
 */
export function ChatSubagents({ sessionId, className }: ChatSubagentsProps) {
  const { sessions } = useClient();
  const byParent = useMemo(() => indexByParent(sessions), [sessions]);
  const directChildren =
    sessionId === undefined ? NO_SESSIONS : (byParent.get(sessionId) ?? NO_SESSIONS);
  const visible = directChildren.length > 0;
  const runningCount = directChildren.filter((child) => child.runStatus === "running").length;
  const {
    open,
    expanded,
    triggerRef,
    attachTree,
    changeOpen,
    onTriggerKeyDown,
    navigateTree,
    toggleBranch,
    openChild,
  } = useSubagentMenu({ visible, byParent });
  // The display clock runs only while the menu is open and one of its rows is running.
  const now = useSecondClock(open && directChildren.some((child) => child.runStatus === "running"));

  // The visible branch is only reachable with a session, so the tree's root id is a
  // string from here on; the length check alone does not narrow it for TypeScript.
  if (!visible || sessionId === undefined) return null;

  const totalLabel = countLabel(directChildren.length);
  const triggerLabel = runningCount > 0 ? runningLabel(runningCount) : totalLabel;

  return (
    <div className={styles.root}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          changeOpen(next);
        }}
      >
        <PopoverTrigger
          ref={triggerRef}
          render={
            <button
              type="button"
              className={cn(styles.trigger, className)}
              aria-label={triggerLabel}
              aria-haspopup="tree"
              data-chat-header-subagents=""
              onKeyDown={onTriggerKeyDown}
            >
              {runningCount > 0 ? <StateDot state="ongoing" className={styles.triggerDot} /> : null}
              <span className={styles.count}>{totalLabel}</span>
              <IconChevronDownRegular
                size={12}
                className={cn(styles.chevron, open && styles.triggerOpen)}
              />
            </button>
          }
        />
        <PopoverPortal>
          <PopoverPositioner
            side="bottom"
            align="start"
            sideOffset={5}
            collisionPadding={12}
            className={styles.positioner}
          >
            <PopoverPopup aria-label={TREE_LABEL} initialFocus={false} className={styles.popup}>
              <MenuSurface className={styles.menu}>
                <div
                  ref={attachTree}
                  role="tree"
                  aria-label={TREE_LABEL}
                  className={styles.menuBody}
                  onKeyDown={navigateTree}
                >
                  <TreeLevel
                    parentId={sessionId}
                    level={1}
                    byParent={byParent}
                    currentSessionId={undefined}
                    expanded={expanded}
                    onToggle={toggleBranch}
                    onOpen={openChild}
                    now={now}
                  />
                </div>
              </MenuSurface>
            </PopoverPopup>
          </PopoverPositioner>
        </PopoverPortal>
      </Popover>
    </div>
  );
}
