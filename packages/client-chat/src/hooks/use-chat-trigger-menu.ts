import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { capTriggerGroups } from "../composer/trigger-items.ts";
import type {
  TriggerCrumb,
  TriggerGroup,
  TriggerHighlight,
  TriggerItem,
  TriggerVerb,
} from "../composer/trigger-items.ts";

/**
 * One composer trigger source. The hook owns the keyboard and the shared highlight;
 * each source owns what a pick means for its own rows.
 */
export type ChatTriggerSource = {
  group: TriggerGroup;
  /** The trail a drilled source shows above the list, when it has one. */
  crumbs?: TriggerCrumb[];
  /** Whether this source is currently offering rows. */
  active: boolean;
  onPick: (item: TriggerItem, verb?: TriggerVerb) => void;
  onCrumb?: (crumb: TriggerCrumb, index: number) => void;
};

type UseChatTriggerMenuOptions = {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  sources: ChatTriggerSource[];
  onDismiss: () => void;
};

export type ChatTriggerMenuState = {
  groups: TriggerGroup[];
  crumbs: Record<string, TriggerCrumb[]>;
  highlight: TriggerHighlight | null;
  onPick: (source: string, index: number, verb?: TriggerVerb) => void;
  onCrumb: (source: string, index: number) => void;
  onHover: (source: string, index: number) => void;
  onDismiss: () => void;
};

/** Every row of every group, in the order the keyboard walks them. */
function triggerRows(groups: TriggerGroup[]): TriggerHighlight[] {
  return groups.flatMap((group) =>
    group.items.map((_, index) => ({ source: group.source, index })),
  );
}

/**
 * The highlight the menu paints: the stored row while it still exists, the first row
 * otherwise. Deriving it rather than resetting it keeps one owner for the highlight —
 * a refinement that removes the highlighted row falls back instead of leaving a
 * dangling `aria-activedescendant`.
 */
function resolveHighlight(
  groups: TriggerGroup[],
  stored: TriggerHighlight | null,
): TriggerHighlight | null {
  const rows = triggerRows(groups);
  const first = rows[0];
  if (first === undefined) return null;
  if (stored === null) return first;
  const index = rows.findIndex((row) => row.source === stored.source && row.index === stored.index);
  return index === -1 ? first : (rows[index] ?? first);
}

function triggerItem(
  groups: TriggerGroup[],
  highlight: TriggerHighlight | null,
): TriggerItem | undefined {
  if (highlight === null) return undefined;
  return groups.find((group) => group.source === highlight.source)?.items[highlight.index];
}

/**
 * The single keyboard owner of the composer's candidate menu, for every trigger
 * source at once: one capture-phase `keydown` on the textarea moves one shared
 * `{ source, index }` highlight, `Enter` settles the highlighted row, `Tab` drills a
 * drillable row and settles any other, and `Escape`/`Shift+Tab` dismiss without
 * settling. The `/` menu and the `@` popover used to install one listener each, and
 * both treated `Tab` as `Enter`.
 */
export function useChatTriggerMenu({
  textareaRef,
  sources,
  onDismiss,
}: UseChatTriggerMenuOptions): ChatTriggerMenuState {
  const [stored, setStored] = useState<TriggerHighlight | null>(null);

  const active = sources.filter((source) => source.active);
  const groups = capTriggerGroups(active.map((source) => source.group));
  const crumbs: Record<string, TriggerCrumb[]> = {};
  for (const source of active) {
    if (source.crumbs !== undefined) crumbs[source.group.source] = source.crumbs;
  }
  const highlight = resolveHighlight(groups, stored);
  const showing = groups.length > 0;

  const pick = useCallback(
    (source: string, index: number, verb?: TriggerVerb) => {
      const entry = sources.find(
        (candidate) => candidate.active && candidate.group.source === source,
      );
      const item = entry?.group.items[index];
      if (entry === undefined || item === undefined) return;
      // A pending refinement has superseded these rows: the highlight can still rest
      // on an old row, so Enter/Tab/click does nothing until the new answer lands.
      if (entry.group.status === "pending") return;
      entry.onPick(item, verb);
    },
    [sources],
  );

  const hover = useCallback((source: string, index: number) => {
    setStored({ source, index });
  }, []);

  const pickCrumb = useCallback(
    (source: string, index: number) => {
      const entry = sources.find((candidate) => candidate.group.source === source);
      const crumb = entry?.crumbs?.[index];
      if (entry === undefined || crumb === undefined) return;
      entry.onCrumb?.(crumb, index);
    },
    [sources],
  );

  // The listener is installed once per open window, not once per render: the handler
  // reads the newest rows through this ref so a keystroke cannot race a re-attach.
  const latest = useRef({ groups, highlight, pick, onDismiss });
  useEffect(() => {
    latest.current = { groups, highlight, pick, onDismiss };
  }, [groups, highlight, pick, onDismiss]);

  useEffect(() => {
    const element = textareaRef.current;
    if (element === null || !showing) return;

    const onKey = (event: KeyboardEvent): void => {
      const current = latest.current;
      if (event.key === "Escape" || (event.key === "Tab" && event.shiftKey)) {
        event.preventDefault();
        event.stopPropagation();
        current.onDismiss();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const rows = triggerRows(current.groups);
        if (rows.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        const at =
          current.highlight === null
            ? -1
            : rows.findIndex(
                (row) =>
                  row.source === current.highlight?.source &&
                  row.index === current.highlight?.index,
              );
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = rows[Math.min(Math.max(at + step, 0), rows.length - 1)];
        if (next !== undefined) setStored(next);
        return;
      }
      if (event.key !== "Enter" && event.key !== "Tab") return;
      // The open menu owns Enter and Tab even when it has no row to settle, so a
      // status-only listing cannot submit the draft under it.
      event.preventDefault();
      event.stopPropagation();
      const settled = resolveHighlight(current.groups, current.highlight);
      const item = triggerItem(current.groups, settled);
      if (settled === null || item === undefined) return;
      const verb: TriggerVerb | undefined =
        event.key === "Tab" && item.drill === true ? "drill" : undefined;
      current.pick(settled.source, settled.index, verb);
    };

    element.addEventListener("keydown", onKey, { capture: true });
    return () => element.removeEventListener("keydown", onKey, { capture: true });
  }, [textareaRef, showing]);

  return {
    groups,
    crumbs,
    highlight,
    onPick: pick,
    onCrumb: pickCrumb,
    onHover: hover,
    onDismiss,
  };
}
