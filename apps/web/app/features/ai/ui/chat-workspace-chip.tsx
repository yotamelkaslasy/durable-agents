import type { WorkspaceRowView } from "@durable-agents/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconChevronDownRegular,
  IconFolderCloseRegular,
  IconFolderOpenRegular,
  IconPlusMedium,
} from "@durable-agents/ui-primitives";

import { workspaceDisplayTitle } from "../workspaces/workspace-label.ts";
import styles from "./chat-workspace-chip.module.css";

/**
 * The blank New Session view's workspace chip (upstream's hero workspace row): the
 * placeholder chip opens the registry's durable workspace rows plus one
 * `Choose folder…` row that hands control to the app's browse picker. A session is
 * created into the workspace the reader picks; there is no unbound session and no
 * second bind step.
 *
 * The chip is a label over the menu, never a store: the view owns the chosen id, and
 * the session's address is what replaces this blank state. The rows come from the
 * registry state, so an empty workspace is a choice even before it has a session.
 */
export function ChatWorkspaceChip({
  workspaces,
  disabled = false,
  onChoose,
  onBrowse,
}: {
  /** The registry rows, in their durable display order. */
  readonly workspaces: readonly WorkspaceRowView[];
  readonly disabled?: boolean;
  /** A chosen row's id; the caller creates the session in that registered workspace. */
  readonly onChoose: (workspaceId: string) => void;
  /** The browse picker: the app's one directory picker, never a second surface. */
  readonly onBrowse: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            aria-label="Choose workspace"
            className={styles.chip}
          />
        }
      >
        <IconFolderCloseRegular className={styles.icon} />
        <span className={styles.label}>Choose workspace</span>
        <IconChevronDownRegular className={styles.chevron} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={styles.menu}>
        {workspaces.map((workspace) => {
          const label = workspaceDisplayTitle(workspace.title);
          return (
            <DropdownMenuItem
              key={workspace.workspaceId}
              className={styles.row}
              onClick={() => onChoose(workspace.workspaceId)}
            >
              <IconFolderOpenRegular className={styles.icon} />
              <span className={styles.rowLabel}>{label}</span>
            </DropdownMenuItem>
          );
        })}
        {workspaces.length === 0 ? null : <DropdownMenuSeparator />}
        <DropdownMenuItem className={styles.row} onClick={onBrowse}>
          <IconPlusMedium className={styles.icon} />
          <span className={styles.rowLabel}>Choose folder…</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
