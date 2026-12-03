/**
 * The rail's view-options menu: how the session list groups the registry rows, orders
 * their sessions and filters archived ones. Presentational: the rail owns the state and
 * the persistence, this menu only reports the chosen value.
 */
import type { ReactElement } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconCheckRegular,
  IconSlidersTwoRegular,
} from "@durable-agents/ui-primitives";

import type { ArchivedFilter } from "./archived-sessions.ts";
import styles from "./chat-session-list.module.css";
import type { SessionGroupBy, SessionOrderBy, SessionViewOptions } from "./view-options.ts";

/**
 * The view-options menu's three sections in the reference's order: group by, separator,
 * order by, separator, then the archived filter (`WorkspaceBrowser.tsx:142-186`; copy
 * `locales.ts:149-159`). The reference's third group mode (`In one list`) is omitted
 * here (decision D2): this rail has no flat list, so the pair below is the whole
 * group-by set.
 */
const GROUP_BY_ITEMS: readonly { readonly groupBy: SessionGroupBy; readonly label: string }[] = [
  { groupBy: "workspace", label: "WorkSpace" },
  { groupBy: "workspace-tree", label: "Workspace Tree" },
];

const ORDER_BY_ITEMS: readonly { readonly orderBy: SessionOrderBy; readonly label: string }[] = [
  { orderBy: "manual", label: "Manual" },
  { orderBy: "updated", label: "Last updated" },
];

/** The filter block, ported verbatim from the reference (`locales.ts:157-159`). */
const FILTER_ITEMS: readonly { readonly filter: ArchivedFilter; readonly label: string }[] = [
  { filter: "default", label: "Hide archived" },
  { filter: "show", label: "All conversations (show archived)" },
  { filter: "only", label: "Archived only" },
];

/** One exclusive choice in a view-options section: the shared check or spacer, then the label. */
function ViewOptionsItem({
  checked,
  label,
  onSelect,
}: {
  readonly checked: boolean;
  readonly label: string;
  readonly onSelect: () => void;
}): ReactElement {
  return (
    <DropdownMenuItem
      role="menuitemradio"
      aria-checked={checked}
      className={styles.menuAction}
      onClick={onSelect}
    >
      {checked ? (
        <IconCheckRegular className={styles.actionIcon} />
      ) : (
        <span className={styles.checkSpacer} aria-hidden />
      )}
      {label}
    </DropdownMenuItem>
  );
}

export interface ChatViewOptionsMenuProps {
  readonly viewOptions: SessionViewOptions;
  readonly archivedFilter: ArchivedFilter;
  readonly onViewOptionsChange: (change: Partial<SessionViewOptions>) => void;
  readonly onArchivedFilterChange: (filter: ArchivedFilter) => void;
}

export function ChatViewOptionsMenu({
  viewOptions,
  archivedFilter,
  onViewOptionsChange,
  onArchivedFilterChange,
}: ChatViewOptionsMenuProps): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<button type="button" aria-label="View options" className={styles.headerIcon} />}
      >
        <IconSlidersTwoRegular className={styles.actionIcon} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={styles.viewOptionsPopup}>
        {/* The reference's group labels; each is a plain block, not a menu
            item, so it carries no role and cannot be selected. */}
        <div className={styles.viewOptionsLabel}>Group by</div>
        {GROUP_BY_ITEMS.map((item) => (
          <ViewOptionsItem
            key={item.groupBy}
            checked={viewOptions.groupBy === item.groupBy}
            label={item.label}
            onSelect={() => onViewOptionsChange({ groupBy: item.groupBy })}
          />
        ))}
        {viewOptions.groupBy === "workspace-tree" ? (
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={viewOptions.nestForks === true}
            className={styles.menuAction}
            onClick={() => onViewOptionsChange({ nestForks: !(viewOptions.nestForks === true) })}
          >
            {viewOptions.nestForks === true ? (
              <IconCheckRegular className={styles.actionIcon} />
            ) : (
              <span className={styles.checkSpacer} aria-hidden />
            )}
            Nest forks
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <div className={styles.viewOptionsLabel}>Order by</div>
        {ORDER_BY_ITEMS.map((item) => (
          <ViewOptionsItem
            key={item.orderBy}
            checked={viewOptions.orderBy === item.orderBy}
            label={item.label}
            onSelect={() => onViewOptionsChange({ orderBy: item.orderBy })}
          />
        ))}
        <DropdownMenuSeparator />
        <div className={styles.viewOptionsLabel}>Filter sessions</div>
        {FILTER_ITEMS.map((item) => (
          <ViewOptionsItem
            key={item.filter}
            checked={archivedFilter === item.filter}
            label={item.label}
            onSelect={() => onArchivedFilterChange(item.filter)}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
