import type { SessionActivity } from "@durable-agents/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@durable-agents/ui-primitives";

import styles from "./chat-stop-archive-dialog.module.css";

/**
 * The rails' active-session confirm dialog, ported from the reference's archive
 * admission flow (`locales.ts:200-214`; `ArchiveSession.tsx:82-152`). A plain archive
 * is attempted first; only when the host refuses it as still active does the page ask
 * for `sessionActivity` and open this dialog, naming the work that the stop would end.
 * The copy is the reference's, with its two named families only: this host's activity
 * model is `turn | subagent | job` and has no scheduled-reminder producer.
 */

/** The line one activity family contributes, in the reference's English. */
export function archiveActivityLine(
  entry: SessionActivity,
  mode: "archive" | "delete" = "archive",
): string {
  switch (entry.kind) {
    case "turn":
      return "The turn in progress";
    // The host never emits a per-item family with no items; the reference formats the
    // count and the recorded names exactly, with no invented fallback wording. A hard
    // delete's descendant family includes forks, so its noun says session, not subagent.
    case "subagent": {
      const items = entry.items ?? [];
      const names = items.map((item) => item.label ?? item.id);
      const noun =
        mode === "delete"
          ? items.length === 1
            ? "running descendant session"
            : "running descendant sessions"
          : items.length === 1
            ? "running subagent"
            : "running subagents";
      return `${items.length} ${noun}: ${names.join(", ")}`;
    }
    case "job": {
      const items = entry.items ?? [];
      const names = items.map((item) => item.label ?? item.id);
      const noun = items.length === 1 ? "background job" : "background jobs";
      return `${items.length} ${noun}: ${names.join(", ")}`;
    }
  }
}

/** Every line the dialog lists, in the host's activity order. */
export function archiveActivityLines(
  activity: readonly SessionActivity[],
  mode: "archive" | "delete" = "archive",
): string[] {
  return activity.map((entry) => archiveActivityLine(entry, mode));
}

/**
 * The stop-and-archive confirmation. The dialog stays open while the stop is in
 * flight and while the host states a refusal, because the pending line and the error
 * line are its own feedback; only a successful second archive closes it.
 */
export function ChatStopArchiveDialog({
  title,
  activity,
  pending,
  error,
  onOpenChange,
  onConfirm,
  mode = "archive",
}: {
  /** The session's display heading, quoted in the description. */
  readonly title: string;
  readonly activity: readonly SessionActivity[];
  readonly pending: boolean;
  readonly error: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
  /** Archive is the reference's own flow; delete uses the same admission with its copy. */
  readonly mode?: "archive" | "delete" | undefined;
}) {
  const deleting = mode === "delete";
  const lines = archiveActivityLines(activity, mode);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent closeLabel="Close">
        <DialogHeader>
          <DialogTitle>
            {deleting ? "Stop and delete this session?" : "Stop and archive this session?"}
          </DialogTitle>
          <DialogDescription>
            {deleting
              ? `“${title}” still has work in progress. Deleting stops it first and permanently removes the session, every branch forked from it, and every subagent session it created. This cannot be undone.`
              : `“${title}” still has work in progress. Archiving stops it first; you can restore the session later from the “All conversations (show archived)” filter in the sidebar, and the stopped work will not resume on its own.`}
          </DialogDescription>
        </DialogHeader>
        <ul aria-label="Work that will be stopped" className={styles.activity}>
          {lines.map((line) => (
            <li key={line} className={styles.activityLine}>
              {line}
            </li>
          ))}
        </ul>
        {error === null ? null : (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        {pending ? (
          <p role="status" className={styles.pending}>
            {deleting ? "Stopping and deleting…" : "Stopping and archiving…"}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={onConfirm}>
            {deleting ? "Stop and delete" : "Stop and archive"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
