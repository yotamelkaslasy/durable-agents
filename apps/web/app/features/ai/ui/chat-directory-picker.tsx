import { useCallback, useEffect, useRef, useState } from "react";
import type { BrowseEntry, BrowseResult } from "@durable-agents/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  IconArrowUpRegular,
  IconChevronRightMedium,
  IconFolderCloseRegular,
  IconHomeRegular,
  ScrollArea,
} from "@durable-agents/ui-primitives";

import { cn } from "../../../lib/cn.ts";
import styles from "./chat-directory-picker.module.css";

/** How long a landed frame keeps painting over the directory being read. */
const LANDING_MS = 200;
/** How long a read may take before the body says what it is doing. */
const SLOW_SCAN_MS = 300;

/** The reference's own fallback when a rejection is not an Error (`chat-directory-picker.tsx:155`). */
const BROWSE_FAILED = "Failed to browse directory";

export type ChatDirectoryPickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (path: string) => void;
  /** The first directory to list; omitted asks the host for its home. */
  startPath?: string | undefined;
  /** One directory's own subdirectories. Rejects with the host's own message. */
  onBrowse: (path?: string) => Promise<BrowseResult>;
};

/** One completed read: either the listing, or the host's refusal. */
type Outcome =
  | { readonly ask: string | undefined; readonly ok: true; readonly result: BrowseResult }
  | { readonly ask: string | undefined; readonly ok: false; readonly message: string };

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function pathBreadcrumbs(currentPath: string): { label: string; path: string }[] {
  const parts = currentPath.split("/").filter(Boolean);
  const crumbs: { label: string; path: string }[] = [{ label: "/", path: "/" }];
  let accumulated = "";
  for (const part of parts) {
    accumulated = `${accumulated}/${part}`;
    crumbs.push({ label: part, path: accumulated });
  }
  return crumbs;
}

/** The directory above `path`, or null at the filesystem root. */
function parentOf(path: string): string | null {
  if (path === "/") return null;
  return path.split("/").slice(0, -1).join("/") || "/";
}

/**
 * Browsing, not typing: one read per directory, one row per subdirectory, and a row
 * both selects and descends. Three bounds keep the body from blanking — the last
 * landed frame carries the landing window, a slow read says so instead of showing an
 * empty directory, and an answer that is not the directory currently being asked about
 * never paints (it is superseded, never an error).
 */
export function ChatDirectoryPicker({
  open,
  onOpenChange,
  onSelect,
  startPath,
  onBrowse,
}: ChatDirectoryPickerProps) {
  const [currentPath, setCurrentPath] = useState<string | undefined>(startPath);
  const [selectedPath, setSelectedPath] = useState<string | undefined>(startPath);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [carryBoundFor, setCarryBoundFor] = useState<string | null>(null);
  const [gateFor, setGateFor] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const latestPath = useRef<string | undefined>(startPath);
  const browseRef = useRef(onBrowse);

  // The parent may pass a fresh closure every render; the request must not re-fire for it.
  useEffect(() => {
    browseRef.current = onBrowse;
  });

  useEffect(() => {
    latestPath.current = currentPath;
  });

  const load = useCallback(async (asked: string | undefined) => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    let answer: BrowseResult;
    try {
      answer = await browseRef.current(asked);
    } catch (cause) {
      // A refusal for a directory the picker has already left never paints.
      if (seq !== requestSeq.current) return;
      setOutcome({ ask: asked, ok: false, message: messageOf(cause) || BROWSE_FAILED });
      return;
    }
    // Superseded: a newer ask owns the body. The answer is dropped, never an error.
    if (seq !== requestSeq.current) return;
    setOutcome({ ask: answer.path, ok: true, result: answer });
    // The answer names the directory it came from: the picker moves to the host's own
    // path rather than painting the listing under a breadcrumb the host did not confirm.
    setCurrentPath(answer.path);
    setSelectedPath((current) =>
      current === undefined || current === asked ? answer.path : current,
    );
  }, []);

  const navigateTo = useCallback(
    (path: string) => {
      setCurrentPath(path);
      setSelectedPath(path);
      void load(path);
    },
    [load],
  );

  // Opening re-reads the directory the picker is on; `startPath` seeds it on mount.
  useEffect(() => {
    if (!open) return;
    void load(latestPath.current);
  }, [open, load]);

  const answered = outcome !== null && outcome.ask === currentPath ? outcome : null;
  const landed = answered !== null && answered.ok ? answered.result : null;
  const failure = answered !== null && !answered.ok ? answered.message : null;
  const loading = landed === null && failure === null;
  const painted = outcome !== null && outcome.ok ? outcome.result : null;

  const askKey = currentPath ?? "";
  useEffect(() => {
    if (!loading) return;
    const key = askKey;
    const carryTimer = window.setTimeout(() => setCarryBoundFor(key), LANDING_MS);
    const gateTimer = window.setTimeout(() => setGateFor(key), SLOW_SCAN_MS);
    return () => {
      window.clearTimeout(carryTimer);
      window.clearTimeout(gateTimer);
    };
  }, [loading, askKey]);

  const carrying = loading && carryBoundFor !== askKey && painted !== null;
  const entries: readonly BrowseEntry[] = landed?.entries ?? (carrying ? painted.entries : []);
  // The crumbs and the parent row follow the directory being read, not the frame the
  // body is still carrying: a reader who just walked into a folder can walk straight back out.
  const shownPath = currentPath ?? landed?.path ?? painted?.path;
  const parentPath = shownPath === undefined ? null : parentOf(shownPath);
  const crumbs = shownPath === undefined ? [] : pathBreadcrumbs(shownPath);
  // The reference reads `selectedPath || currentPath`; here the first ask may omit the
  // path, so until the host echoes its home there is no directory to select.
  const chosen = selectedPath ?? shownPath;

  const renderEntries = (rows: readonly BrowseEntry[]) => (
    <div className={styles.listingColumn} data-directory-listing="">
      {rows.map((entry) => (
        <button
          key={entry.path}
          type="button"
          className={cn(styles.accent3, selectedPath === entry.path && styles.accent)}
          onClick={() => {
            setSelectedPath(entry.path);
            navigateTo(entry.path);
          }}
        >
          <IconFolderCloseRegular className={styles.entryIcon} />
          <span>{entry.name}</span>
        </button>
      ))}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel="Close" className={styles.lg}>
        <DialogHeader>
          <DialogTitle>Browse directories</DialogTitle>
        </DialogHeader>
        <div className={styles.picker}>
          {/* Breadcrumbs */}
          <div className={styles.breadcrumbs}>
            {crumbs.map((crumb, index) => (
              <span key={crumb.path} className={styles.crumb}>
                {index > 0 && <IconChevronRightMedium className={styles.crumbSeparator} />}
                {index === 0 ? (
                  <button
                    type="button"
                    className={styles.crumbButton}
                    onClick={() => navigateTo("/")}
                  >
                    <IconHomeRegular className={styles.homeIcon} />
                  </button>
                ) : index === crumbs.length - 1 ? (
                  <span className={styles.crumbLabel}>{crumb.label}</span>
                ) : (
                  <button
                    type="button"
                    className={styles.crumbButton}
                    onClick={() => navigateTo(crumb.path)}
                  >
                    {crumb.label}
                  </button>
                )}
              </span>
            ))}
          </div>

          {/* Parent directory link */}
          {parentPath !== null && (
            <button type="button" className={styles.accent2} onClick={() => navigateTo(parentPath)}>
              <IconArrowUpRegular className={styles.entryIcon} />
              <span className={styles.parentEntryText}>..</span>
            </button>
          )}

          {/* Directory listing */}
          <ScrollArea className={styles.listingViewport}>
            {failure !== null ? (
              <div className={styles.errorState}>{failure}</div>
            ) : carrying ? (
              <div data-landing-frame="">{renderEntries(entries)}</div>
            ) : landed !== null && entries.length === 0 ? (
              <div className={styles.emptyState}>No subdirectories</div>
            ) : landed !== null ? (
              renderEntries(entries)
            ) : gateFor === askKey ? (
              <div className={styles.emptyState} data-scan-gated="">
                Still scanning this directory…
              </div>
            ) : (
              <div className={styles.emptyState}>Loading…</div>
            )}
          </ScrollArea>
        </div>
        <div className={styles.footer}>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={chosen === undefined}
            onClick={() => {
              if (chosen !== undefined) onSelect(chosen);
            }}
          >
            Select this directory
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
