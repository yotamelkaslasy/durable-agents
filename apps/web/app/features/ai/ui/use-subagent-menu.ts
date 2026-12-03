/**
 * The session header subagent menu's state and handlers: the click toggle, the first-row
 * focus request and the focus restore, the branch expansion and the child navigation.
 * Split out of `chat-subagents.tsx`, which keeps the control's props, render and
 * deviation note.
 *
 * The menu opens on a click like the jobs popover; there is no hover-open path.
 * The menu is placed by the local base-ui popover positioner rather than
 * `useAnchoredPosition`.
 */
import { useCallback, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { useNavigate } from "react-router";
import type { SessionSummary } from "@durable-agents/contracts";

import { NO_SESSIONS, treeItems } from "./subagent-catalog.ts";

export type SubagentMenuOptions = {
  /** Whether the roster still has a direct child, so the trigger and its menu exist. */
  readonly visible: boolean;
  /** The roster's subagent sessions indexed by the parent that created them. */
  readonly byParent: ReadonlyMap<string, readonly SessionSummary[]>;
};

export type SubagentMenu = {
  readonly open: boolean;
  readonly expanded: ReadonlySet<string>;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly attachTree: (node: HTMLDivElement | null) => void;
  readonly changeOpen: (next: boolean, restoreFocus?: boolean) => void;
  readonly onTriggerKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  readonly navigateTree: (event: KeyboardEvent<HTMLDivElement>) => void;
  readonly toggleBranch: (childSessionId: string) => void;
  readonly openChild: (child: SessionSummary) => void;
};

/**
 * The menu's open/expansion state and every handler the control's render needs: the
 * trigger's click toggle and ArrowDown entry, the tree's keyboard walk, and a row's
 * expand/navigate actions.
 * @param options - the visible state and the roster index the tree walks.
 * @returns the menu state plus the trigger and tree handlers.
 */
export function useSubagentMenu({ visible, byParent }: SubagentMenuOptions): SubagentMenu {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const triggerRef = useRef<HTMLButtonElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  // The last trigger key asked for the first row. base-ui mounts the portalled popup in
  // its own commit, so the request takes effect when the tree node attaches rather than
  // in an effect that could run while the portal is still absent.
  const focusFirstRow = useRef(false);
  const attachTree = useCallback((node: HTMLDivElement | null) => {
    treeRef.current = node;
    if (node === null || !focusFirstRow.current) return;
    focusFirstRow.current = false;
    treeItems(node)[0]?.focus();
  }, []);

  const changeOpen = (next: boolean, restoreFocus = false): void => {
    setOpen(next);
    if (!next) {
      setExpanded(new Set());
    }
    if (restoreFocus) {
      queueMicrotask(() => {
        triggerRef.current?.focus();
      });
    }
  };

  // A roster update that removes the last child removes the trigger: the menu closes
  // before its only reason to exist does (the jobs popover's same rule, and the same
  // render-phase adjustment).
  if (!visible && open) {
    setOpen(false);
    setExpanded(new Set());
  }

  const focusAt = (index: number): void => {
    const items = treeItems(treeRef.current);
    if (items.length === 0) return;
    items[(index + items.length) % items.length]?.focus();
  };

  /** The tree's own navigation: ArrowUp/Down walk, Home/End jump, Escape closes. */
  const navigateTree = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = treeItems(treeRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      changeOpen(false, true);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusAt(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusAt(items.length - 1);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      focusAt(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusAt(index < 0 ? items.length - 1 : index - 1);
    }
  };

  const toggleBranch = (childSessionId: string): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(childSessionId)) {
        // Collapsing a branch forgets its whole subtree's expansion (upstream closeBranch).
        const stack = [childSessionId];
        while (stack.length > 0) {
          const parent = stack.pop();
          if (parent === undefined) break;
          next.delete(parent);
          for (const child of byParent.get(parent) ?? NO_SESSIONS) stack.push(child.id);
        }
      } else {
        next.add(childSessionId);
      }
      return next;
    });
  };

  const openChild = (child: SessionSummary): void => {
    navigate(`/dashboard/chat/${child.id}`);
    changeOpen(false);
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    if (open) {
      treeItems(treeRef.current)[0]?.focus();
      return;
    }
    focusFirstRow.current = true;
    changeOpen(true);
  };

  return {
    open,
    expanded,
    triggerRef,
    attachTree,
    changeOpen,
    onTriggerKeyDown,
    navigateTree,
    toggleBranch,
    openChild,
  };
}
