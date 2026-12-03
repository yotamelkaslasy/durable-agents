import { useEffect, useRef, useState, type ReactElement } from "react";
import { IconCopyMedium, writeClipboard } from "@durable-agents/ui-primitives";

import { abbreviateHomePath, formatWorkspaceCreated } from "../workspaces/workspace-path.ts";
import styles from "./chat-workspace-hover-card.module.css";
import { RailHoverCard, RailHoverCardContent, RailHoverCardTrigger } from "./rail-hover-card.tsx";

/** How long an accepted copy claims "Copied", as the reference's hover card does. */
const COPIED_MS = 1_000;

/**
 * The workspace header's hover card body, ported from the reference's
 * `WorkspaceHoverContent` (`rows/Rows.tsx:161-173`, copy `locales.ts:244-246`): the
 * title, the directory path abbreviated against the host account's home, and the
 * absolute creation time. The whole card is the copy-path affordance
 * (`HoverCard.tsx:225-280`): it is a keyboard-reachable button labelled
 * `Copy: <path>`, copies the exact stored path, and swaps to "Copied" for one second.
 * A refused clipboard write never claims copied. An active text selection suppresses
 * the copy, so selecting the path does not fire it.
 */
export function WorkspaceHoverContent({
  title,
  path,
  createdAt,
  home,
}: {
  readonly title: string;
  readonly path: string;
  readonly createdAt: number;
  readonly home: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  async function copyPath() {
    const selection =
      typeof window === "undefined" ? "" : (window.getSelection()?.toString() ?? "");
    if (selection !== "") return;
    const accepted = await writeClipboard(path);
    if (!accepted) return;
    setCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
  }

  return (
    <button
      type="button"
      className={styles.content}
      aria-label={`Copy: ${path}`}
      onClick={() => void copyPath()}
    >
      <span className={styles.title}>{title}</span>
      <span className={styles.path}>{abbreviateHomePath(path, home)}</span>
      <span className={styles.created}>{`Created ${formatWorkspaceCreated(createdAt)}`}</span>
      <span className={styles.copyLine} data-copy-state={copied ? "copied" : "idle"}>
        {copied ? null : <IconCopyMedium size={12} />}
        {copied ? "Copied" : "Copy"}
      </span>
    </button>
  );
}

/**
 * The workspace header row's hover/focus preview (upstream's `ProjectRowItem` HoverCard,
 * `rows/Rows.tsx:311-329`): an 800ms dwell on the header row, the card to the right,
 * and no card for the Ungrouped bucket — the rail only wraps real registry rows.
 * `disabled` suppresses the card while the row's context menu is open, which is upstream's
 * own rule (`disabled={menuOpen}`); base-ui has no disabled prop, so the card is
 * controlled closed for that interval instead.
 */
export function ChatWorkspaceHoverCard({
  title,
  path,
  createdAt,
  home,
  disabled = false,
  row,
}: {
  readonly title: string;
  readonly path: string;
  readonly createdAt: number;
  readonly home: string;
  readonly disabled?: boolean;
  readonly row: (render: ReactElement) => ReactElement;
}) {
  // Always controlled: `disabled` closes the card while the row's menu is open, and
  // an always-controlled root never switches between controlled and uncontrolled as
  // the menu opens and closes. base-ui's controlled root does not call `onOpenChange`
  // when it is forced closed, so the effect also resets the open state — otherwise the
  // card would pop back open the moment the menu closes.
  /* oxlint-disable react-hooks/set-state-in-effect -- base-ui's controlled root does
     not call `onOpenChange` when it is forced closed, so this effect is the sync point
     that drops the stale open state while the row's menu is open. */
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <RailHoverCard open={disabled ? false : open} onOpenChange={setOpen}>
      {row(<RailHoverCardTrigger delay={800} closeDelay={100} render={<button type="button" />} />)}
      <RailHoverCardContent side="right" align="start" sideOffset={8}>
        <WorkspaceHoverContent title={title} path={path} createdAt={createdAt} home={home} />
      </RailHoverCardContent>
    </RailHoverCard>
  );
}
