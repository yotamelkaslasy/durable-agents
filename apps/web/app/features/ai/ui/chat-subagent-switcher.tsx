import { useMemo } from "react";
import {
  IconChevronsUpDownMedium,
  MenuSurface,
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTrigger,
} from "@durable-agents/ui-primitives";

import { useClient } from "../../../client.tsx";
import styles from "./chat-subagents.module.css";
import { indexByParent, NO_SESSIONS } from "./subagent-catalog.ts";
import { TreeLevel } from "./subagent-tree-level.tsx";
import { useSubagentMenu } from "./use-subagent-menu.ts";
import { useSecondClock } from "./use-second-clock.ts";

/** Upstream `tree.aria`: the portalled tree's accessible name. */
const TREE_LABEL = "Subagent sessions";

export type ChatSubagentSwitcherProps = {
  /** The conversation this crumb stands for; the menu marks it as current. */
  readonly sessionId: string;
  /**
   * The session whose direct subagent children the menu lists — the crumb's own parent. Absent
   * draws no menu: an ancestor at the top of the lineage has no sibling catalog.
   */
  readonly parentSessionId?: string | undefined;
  /** The crumb's own words, already resolved by the header. */
  readonly title: string;
  /**
   * `current` is the open conversation's crumb: one button carrying the title and the unfold
   * glyph. `ancestor` is the icon-only button the header seats beside an ancestor's link.
   */
  readonly variant: "current" | "ancestor";
};

/**
 * One subagent lineage crumb's sibling switcher: upstream's `CatalogDropdown variant="switcher"`
 * (`ui-subagent/src/client/SubagentHeaderLineage.tsx:709-830`), reduced to what this host's
 * roster can answer.
 *
 * Upstream opens an ancestor's menu on hover while a click navigates. This app has no
 * hover-open menu (`use-subagent-menu.ts`), so the two actions get two hit areas: the
 * ancestor's title stays a link and this component draws the menu button beside it. The open
 * conversation has no destination, so its whole crumb is the button.
 *
 * The menu is the parent's direct catalog: the current conversation beside its siblings, the
 * current row checked. Named deviations from upstream: rows stack the ledger token total above
 * the roster's own wall-clock span in place of an active-turn duration, and there is no
 * right-sidebar arrow because this host has no addressed sidebar chat.
 */
export function ChatSubagentSwitcher({
  sessionId,
  parentSessionId,
  title,
  variant,
}: ChatSubagentSwitcherProps) {
  const { sessions } = useClient();
  const byParent = useMemo(() => indexByParent(sessions), [sessions]);
  const siblings =
    parentSessionId === undefined ? NO_SESSIONS : (byParent.get(parentSessionId) ?? NO_SESSIONS);
  const visible = parentSessionId !== undefined && siblings.length > 0;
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
  // The display clock runs only while the menu is open and one of its rows is running; the
  // closed menu unmounts nothing this hook reads, so a settled catalog never starts an interval.
  const now = useSecondClock(open && siblings.some((child) => child.runStatus === "running"));

  if (parentSessionId === undefined || siblings.length === 0) {
    // No sibling catalog: the open crumb still names itself; an ancestor's own link stands alone.
    return variant === "current" ? <span className={styles.switcherTitle}>{title}</span> : null;
  }

  return (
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
            className={variant === "current" ? styles.switcherTrigger : styles.switcherGlyphButton}
            aria-haspopup="tree"
            aria-expanded={open}
            {...(variant === "current" ? {} : { "aria-label": `Switch subagent: ${title}` })}
            data-chat-header-switcher={variant}
            onKeyDown={onTriggerKeyDown}
          >
            {variant === "current" ? <span className={styles.switcherTitle}>{title}</span> : null}
            <IconChevronsUpDownMedium size={12} className={styles.switcherGlyph} />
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
                  parentId={parentSessionId}
                  level={1}
                  byParent={byParent}
                  currentSessionId={sessionId}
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
  );
}
