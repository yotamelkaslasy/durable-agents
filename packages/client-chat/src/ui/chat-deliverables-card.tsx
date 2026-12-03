import { useState, type ReactNode } from "react";
import {
  FileTypeIcon,
  IconChevronDownMedium,
  IconChevronUpMedium,
  fileExtension,
} from "@durable-agents/ui-primitives";
import type { PresentedFileView } from "@durable-agents/contracts";

import { cn } from "../lib/cn.ts";
import styles from "./chat-deliverables-card.module.css";

/**
 * The closing turn's delivered files, ported from upstream's turn-tail delivery card
 * (`packages/client/ui-deliverables/src/client/Deliverables.tsx:94-127`,
 * `Deliverables.module.css:2-32`, `PresentedFileCard.tsx:12-58`).
 *
 * **What ships here.** A headerless two-column card grid — one full-width column for a
 * turn that delivered a single file, one column below a 620px container — each card a
 * 60px row with a 40px icon tile, the basename and description, and the full path as
 * its `title`; after four files a fold with upstream's "All {count} files" / "Collapse"
 * copy and down/up chevrons. Absent or empty `files` renders nothing at all.
 *
 * **Deliberate deviations and residuals** (for the phase Agent Note):
 * - No preview control and no preview destination. Upstream's card is one full-card preview
 *   button that opens the right Sidebar's file view; this host has no Document preview
 *   rail tab, so the whole gesture is gone: no preview button, no hover "Preview in
 *   sidebar" hint, no opening/opened/error status line. The name, description and
 *   `title` path are the affordances; the `present` tool row still carries the files.
 * - No changed-files card precedes the grid: a per-turn changed-files producer does not
 *   exist on this host.
 * - No host desktop capability row (`hostStatus`/retry) and no native open/reveal: the
 *   host is a local Node process, not a desktop shell.
 * - No success-fade animation; the sheet keeps only the ported 120ms fill/hover
 *   transition.
 * - No i18n: upstream's `presented.*` English dictionary entries are literals here.
 * - The `title` is the contract's workspace-relative path; upstream resolves it against the
 *   session cwd, which this component is not given.
 */

/** Upstream's fold point (`Deliverables.tsx:20`): four cards show, the rest fold. */
const COLLAPSED_PRESENTED_COUNT = 4;

/** A path's last segment, either separator (upstream `presented.ts:84-87`). */
function basename(path: string): string {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at === -1 ? path : path.slice(at + 1);
}

/**
 * Upstream `PresentedFileCard.tsx:12-15`, ported verbatim: the declared description drops a
 * trailing parenthetical (ASCII or full-width) before the extension/`File` fallback
 * applies, and a description that trims to nothing reads as the fallback.
 */
function cardDescription(description: string | undefined, fallback: string): string {
  const trimmed = description?.replace(/\s*(?:\([^()]*\)|（[^（）]*）)\s*$/u, "").trim();
  return trimmed === undefined || trimmed === "" ? fallback : trimmed;
}

export type ChatDeliverablesCardProps = {
  /**
   * The closing turn's declared files (`TurnView.delivered`). Absent or empty means the
   * turn declared none, and the tail renders nothing — no header, no count.
   */
  readonly files?: readonly PresentedFileView[] | undefined;
  readonly className?: string | undefined;
  /**
   * Contributed per-file actions. Rendered in the card's actions slot beside the file
   * text — never inside another control, so an action can be a button and nothing nests.
   */
  readonly renderActions?: ((file: PresentedFileView) => ReactNode) | undefined;
};

/**
 * The turn's delivered files as cards: an icon tile and a name/description pair per
 * delivery, the full path as the card's `title`, and upstream's fold once there are more
 * than four. The card carries no preview target on this host.
 */
export function ChatDeliverablesCard({
  files,
  className,
  renderActions,
}: ChatDeliverablesCardProps) {
  const [expanded, setExpanded] = useState(false);
  const delivered = files ?? [];
  if (delivered.length === 0) return null;

  const collapsible = delivered.length > COLLAPSED_PRESENTED_COUNT;
  const shown =
    collapsible && !expanded ? delivered.slice(0, COLLAPSED_PRESENTED_COUNT) : delivered;

  return (
    <div className={cn(styles.root, className)} data-chat-deliverables-card="">
      <div
        className={styles.presented}
        data-presented-files-row=""
        data-single={delivered.length === 1 ? "true" : undefined}
      >
        {shown.map((file) => {
          const name = basename(file.path);
          const fallback = fileExtension(name).toUpperCase() || "File";
          return (
            <div key={file.path} className={styles.file} data-presented-file="" title={file.path}>
              <span className={styles.fileIcon}>
                <FileTypeIcon path={file.path} size={20} />
              </span>
              <div className={styles.fileBody}>
                <div className={styles.details}>
                  <span className={styles.fileName}>{name}</span>
                  <span className={styles.description}>
                    {cardDescription(file.description, fallback)}
                  </span>
                </div>
                {renderActions === undefined ? null : (
                  <div className={styles.actions}>{renderActions(file)}</div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {collapsible ? (
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={expanded}
          aria-label={
            expanded
              ? "Collapse delivered files"
              : `Show all ${String(delivered.length)} delivered files`
          }
          onClick={() => {
            setExpanded((value) => !value);
          }}
        >
          <span>{expanded ? "Collapse" : `All ${String(delivered.length)} files`}</span>
          {expanded ? <IconChevronUpMedium size={14} /> : <IconChevronDownMedium size={14} />}
        </button>
      ) : null}
    </div>
  );
}
