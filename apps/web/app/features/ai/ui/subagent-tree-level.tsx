/**
 * One catalog level of the session header's subagent tree: upstream's recursive tree row
 * (`packages/client/ui-subagent/src/client/SubagentHeaderLineage.tsx`),
 * moved verbatim out of `chat-subagents.tsx`. The catalog predicates live in
 * `subagent-catalog.ts` and the sheet stays `chat-subagents.module.css`, because the
 * trigger and the tree share one ported surface.
 */
import type { KeyboardEvent } from "react";
import type { SessionSummary } from "@durable-agents/contracts";
import { IconCheckRegular, IconChevronRightRegular, StateDot } from "@durable-agents/ui-primitives";

import { cn } from "../../../lib/cn.ts";
import { sessionHeading } from "./session-label.ts";
import { activityOf, NO_SESSIONS, rowMetrics } from "./subagent-catalog.ts";
import styles from "./chat-subagents.module.css";

type TreeLevelProps = {
  readonly parentId: string;
  readonly level: number;
  readonly byParent: ReadonlyMap<string, readonly SessionSummary[]>;
  readonly currentSessionId: string | undefined;
  readonly expanded: ReadonlySet<string>;
  readonly onToggle: (childSessionId: string) => void;
  readonly onOpen: (child: SessionSummary) => void;
  /** The catalog's display clock; a settled row measures its own recorded span instead. */
  readonly now?: number | undefined;
};

/**
 * One catalog level. A row names the child, its activity, the fixed two-row metrics column (the
 * ledger token total above the wall-clock span the roster can account for) and, when it is the
 * open conversation, the reference's current-row check. A child of a child gets a disclosure,
 * and only an explicit expansion renders the next level (upstream's lazy tree).
 */
export function TreeLevel({
  parentId,
  level,
  byParent,
  currentSessionId,
  expanded,
  onToggle,
  onOpen,
  now,
}: TreeLevelProps) {
  const children = byParent.get(parentId);
  if (children === undefined || children.length === 0) return null;
  return (
    <>
      {children.map((child) => {
        const descendants = byParent.get(child.id) ?? NO_SESSIONS;
        const hasChildren = descendants.length > 0;
        const isExpanded = hasChildren && expanded.has(child.id);
        const { word, dot } = activityOf(child);
        const label = sessionHeading(child.id, child.title);
        const isCurrent = child.id === currentSessionId;
        const { tokens, duration } = rowMetrics(child, now);
        const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            onOpen(child);
            return;
          }
          // Upstream's branch keys: the right arrow opens a collapsed branch, the left one
          // closes an open branch; a leaf leaves both to the tree's own navigation.
          const expandable = event.key === "ArrowRight" && hasChildren && !isExpanded;
          const collapsible = event.key === "ArrowLeft" && hasChildren && isExpanded;
          if (!expandable && !collapsible) return;
          event.preventDefault();
          event.stopPropagation();
          onToggle(child.id);
        };
        return (
          <div key={child.id} className={styles.node}>
            <div
              role="treeitem"
              tabIndex={0}
              aria-level={level}
              aria-current={isCurrent || undefined}
              aria-label={`${label} ${word}${tokens === undefined ? "" : ` ${tokens}`}${
                duration === undefined ? "" : ` ${duration}`
              }`}
              {...(hasChildren ? { "aria-expanded": isExpanded } : {})}
              className={styles.row}
              onClick={() => {
                onOpen(child);
              }}
              onKeyDown={onKeyDown}
            >
              {hasChildren ? (
                <button
                  type="button"
                  tabIndex={-1}
                  className={cn(styles.disclosure, isExpanded && styles.disclosureOpen)}
                  aria-label={
                    isExpanded ? `Collapse ${label} descendants` : `Expand ${label} descendants`
                  }
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onToggle(child.id);
                  }}
                >
                  <IconChevronRightRegular />
                </button>
              ) : (
                <span className={styles.disclosureSpace} aria-hidden="true" />
              )}
              <span className={styles.rowActivitySlot}>
                <StateDot state={dot} />
              </span>
              <span className={styles.content}>
                <span className={cn(styles.label, isCurrent && styles.currentLabel)}>{label}</span>
                <span className={styles.summary}>{word}</span>
              </span>
              {tokens === undefined && duration === undefined ? null : (
                <span className={styles.metrics}>
                  {/* Fixed rows: tokens are always line 1 and the span always line 2, so a
                      mixed list stays aligned and an absent fact leaves its line empty. */}
                  {tokens === undefined ? null : (
                    <span className={styles.metricTokens}>{tokens}</span>
                  )}
                  {duration === undefined ? null : (
                    <span className={styles.metricDuration}>{duration}</span>
                  )}
                </span>
              )}
              {/* The current conversation's decorative check; the slot is on every row so the
                  metrics column keeps one right edge. */}
              <span className={styles.checkSlot} aria-hidden="true">
                {isCurrent ? <IconCheckRegular size={14} /> : null}
              </span>
            </div>
            {isExpanded ? (
              <div role="group" className={styles.children}>
                <TreeLevel
                  parentId={child.id}
                  level={level + 1}
                  byParent={byParent}
                  currentSessionId={currentSessionId}
                  expanded={expanded}
                  onToggle={onToggle}
                  onOpen={onOpen}
                  now={now}
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
