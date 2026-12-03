import { useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldLabel,
  Input,
} from "@durable-agents/ui-primitives";

import styles from "./chat-workspace-rename-dialog.module.css";

/** The host's own refusal copy when a rename fails for a reason the page cannot pre-check. */
const CONFLICT_COPY = "A workspace with this name already exists.";

/**
 * The rail's workspace rename dialog, ported from upstream's browser-level Rename dialog.
 * The draft is seeded with the row's displayed label but compared against the stored
 * title: confirming the automatic default's display copy therefore pins it as a real
 * title, exactly as upstream does. Blank and duplicate titles are refused locally (the host
 * refuses them too); the host's own words for any other failure render in place and the
 * dialog stays open, because the sentence that explains the refusal is inside it.
 *
 * The list mounts this only while a rename is requested, so a new request starts with a
 * fresh draft and no reset effect is needed.
 */
export function ChatWorkspaceRenameDialog({
  initialTitle,
  storedTitle,
  takenTitles,
  pending,
  error,
  onOpenChange,
  onRename,
}: {
  /** The row's displayed label, which seeds the input. */
  readonly initialTitle: string;
  /** The row's stored title, which the duplicate check and the no-op check compare against. */
  readonly storedTitle: string;
  /** The other rows' stored titles; a trimmed match is a duplicate the host would refuse. */
  readonly takenTitles: readonly string[];
  readonly pending: boolean;
  /** The host's refusal from the last attempt, rendered in place. */
  readonly error: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (title: string) => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const trimmed = title.trim();
  const duplicate = trimmed !== storedTitle && takenTitles.includes(trimmed);
  const invalid = trimmed.length === 0 || duplicate;

  function submit() {
    if (pending || invalid) return;
    onRename(trimmed);
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Rename workspace</DialogTitle>
          <DialogDescription>Changes the name shown in the workspace list.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field>
            <FieldLabel htmlFor="workspace-rename-title">Name</FieldLabel>
            <Input
              id="workspace-rename-title"
              value={title}
              maxLength={60}
              autoFocus
              disabled={pending}
              aria-invalid={duplicate || undefined}
              onChange={(event) => setTitle(event.target.value)}
            />
            {duplicate ? (
              <p role="alert" className={styles.conflict}>
                {CONFLICT_COPY}
              </p>
            ) : null}
            {error === null ? null : (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || invalid}>
              {pending ? "Saving…" : "Rename"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
