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

interface ChatRenameDialogProps {
  readonly initialTitle: string;
  readonly pending: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (title: string) => void;
}

/**
 * The reference's rename dialog: one required name, applied by the host. The list
 * mounts it only while a rename is requested, so a new request starts a fresh
 * draft without a reset effect.
 */
export function ChatRenameDialog({
  initialTitle,
  pending,
  onOpenChange,
  onRename,
}: ChatRenameDialogProps) {
  const [title, setTitle] = useState(initialTitle);
  const trimmed = title.trim();

  function submit() {
    if (pending || trimmed.length === 0) return;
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
          <DialogTitle>Rename session</DialogTitle>
          <DialogDescription>
            Changes the name shown in the session list and header.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field>
            <FieldLabel htmlFor="session-rename-title">Name</FieldLabel>
            <Input
              id="session-rename-title"
              value={title}
              maxLength={60}
              autoFocus
              disabled={pending}
              onChange={(event) => setTitle(event.target.value)}
            />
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
            <Button type="submit" disabled={pending || trimmed.length === 0}>
              {pending ? "Saving…" : "Rename"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
