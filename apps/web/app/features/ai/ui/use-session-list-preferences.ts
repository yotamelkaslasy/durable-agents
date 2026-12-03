/**
 * The rail's three browser preferences — the closed folders, the archived filter and the
 * view options. Plain state seeded from the dashboard loader's cookie mirror; a change
 * writes the component's own localStorage record plus the mirror (`tree-first-paint.ts`).
 * The `firstPaint` argument is optional so an isolated test keeps the defaults.
 */
import { useLayoutEffect, useRef, useState } from "react";

import {
  persistArchivedFilter,
  persistFoldersClosed,
  persistViewOptions,
  type TreeFirstPaint,
} from "../../../components/layout/tree-first-paint.ts";
import {
  DEFAULT_ARCHIVED_FILTER,
  readStoredArchivedFilter,
  type ArchivedFilter,
} from "./archived-sessions.ts";
import {
  closedFoldersFromKeys,
  readStoredClosedFolders,
  type ClosedFolders,
} from "./closed-folders.ts";
import {
  DEFAULT_VIEW_OPTIONS,
  readStoredViewOptions,
  type SessionViewOptions,
} from "./view-options.ts";

export interface SessionListPreferences {
  readonly closed: ClosedFolders;
  readonly archivedFilter: ArchivedFilter;
  readonly viewOptions: SessionViewOptions;
  readonly toggleFolder: (key: string) => void;
  /** Open each named folder (a search reveal opens the hit's path), and mirror it. */
  readonly openFolders: (keys: readonly string[]) => void;
  readonly changeArchivedFilter: (filter: ArchivedFilter) => void;
  readonly changeViewOptions: (change: Partial<SessionViewOptions>) => void;
  readonly selectManualOrder: () => void;
}

export function useSessionListPreferences(
  firstPaint: TreeFirstPaint | undefined,
): SessionListPreferences {
  const [closed, setClosed] = useState<ClosedFolders>(() =>
    closedFoldersFromKeys(firstPaint?.foldersClosed ?? []),
  );
  const [archivedFilter, setArchivedFilter] = useState<ArchivedFilter>(
    () => firstPaint?.archivedFilter ?? DEFAULT_ARCHIVED_FILTER,
  );
  const [viewOptions, setViewOptions] = useState<SessionViewOptions>(
    () => firstPaint?.viewOptions ?? DEFAULT_VIEW_OPTIONS,
  );

  // One-time migration for a reader whose only records predate the cookie mirror: the
  // loader reports `default` when not all three cookies parsed, so the old localStorage
  // records are the truth. A layout effect applies them before paint; seeding state from
  // storage during render is what made the server and client first renders disagree.
  // The ref keeps the migration to one pass even if a later navigation re-runs the loader.
  const migrated = useRef(false);
  const firstPaintSource = firstPaint?.source ?? "default";
  useLayoutEffect(() => {
    if (migrated.current || firstPaintSource !== "default") return;
    migrated.current = true;
    const storedClosed = readStoredClosedFolders();
    const storedFilter = readStoredArchivedFilter();
    const storedOptions = readStoredViewOptions();
    setClosed(storedClosed);
    setArchivedFilter(storedFilter);
    setViewOptions(storedOptions);
    persistFoldersClosed(storedClosed);
    persistArchivedFilter(storedFilter);
    persistViewOptions(storedOptions);
  }, [firstPaintSource]);

  function toggleFolder(key: string) {
    setClosed((current) => {
      const next = { ...current };
      if (next[key] === true) delete next[key];
      else next[key] = true;
      persistFoldersClosed(next);
      return next;
    });
  }

  /**
   * Open the folders on a revealed session's path. The write stays outside the state
   * updater, like `changeViewOptions`, so a double-invoked updater cannot double-write
   * the record.
   */
  function openFolders(keys: readonly string[]) {
    const next = { ...closed };
    let changed = false;
    for (const key of keys) {
      if (next[key] !== true) continue;
      delete next[key];
      changed = true;
    }
    if (!changed) return;
    setClosed(next);
    persistFoldersClosed(next);
  }

  /** Move the archived filter and mirror it: the tree, the record, and the cookie. */
  function changeArchivedFilter(filter: ArchivedFilter) {
    setArchivedFilter(filter);
    persistArchivedFilter(filter);
  }

  /**
   * Move one view option and mirror it: the tree, the record, and the cookie. The write
   * stays outside the state updater, which React may run twice (a side effect there
   * would double-write the record); the handlers are the only writers, one at a time.
   */
  function changeViewOptions(change: Partial<SessionViewOptions>) {
    const next = { ...viewOptions, ...change };
    setViewOptions(next);
    persistViewOptions(next);
  }

  /**
   * A committed drop switches the order to Manual, the reference's `setSessionOrder`
   * (`stores.ts:114-121`): the host now holds the order the reader dragged into, and a
   * recency sort would immediately hide that edit.
   */
  function selectManualOrder() {
    changeViewOptions({ orderBy: "manual" });
  }

  return {
    closed,
    archivedFilter,
    viewOptions,
    toggleFolder,
    openFolders,
    changeArchivedFilter,
    changeViewOptions,
    selectManualOrder,
  };
}
