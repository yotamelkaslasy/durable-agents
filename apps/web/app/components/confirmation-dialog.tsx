import { useState } from "react";
import type { ReactElement, ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Field,
  FieldLabel,
  Input,
} from "@durable-agents/ui-primitives";

import styles from "./confirmation-dialog.module.css";

interface ConfirmationDialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger?: ReactElement;
  title: ReactNode;
  description: ReactNode;
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  onConfirm: () => void;
  isPending?: boolean;
  destructive?: boolean;
  confirmationText?: string;
  confirmationLabel?: ReactNode;
  additionalFields?: ReactNode;
  isValid?: boolean;
}

export function ConfirmationDialog({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  onConfirm,
  isPending = false,
  destructive = true,
  confirmationText,
  confirmationLabel,
  additionalFields,
  isValid = true,
}: ConfirmationDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [typedValue, setTypedValue] = useState("");

  const isControlled = open !== undefined;
  const handleOpenChange = (next: boolean) => {
    if (!next) setTypedValue("");
    onOpenChange?.(next);
    if (!isControlled) setUncontrolledOpen(next);
  };

  const typedConfirmed =
    confirmationText === undefined || typedValue.toLowerCase() === confirmationText.toLowerCase();
  const resolvedConfirmLabel =
    confirmLabel ?? (confirmationText === undefined ? "Confirm" : "Delete");
  const pendingLabel = confirmationText === undefined ? "Loading..." : "Deleting...";

  return (
    <AlertDialog open={isControlled ? open : uncontrolledOpen} onOpenChange={handleOpenChange}>
      {trigger ? <AlertDialogTrigger render={trigger} /> : null}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {additionalFields}
        {confirmationText !== undefined ? (
          <Field>
            <FieldLabel className={styles.selectAuto}>{confirmationLabel}</FieldLabel>
            <Input
              value={typedValue}
              onChange={(event) => setTypedValue(event.target.value)}
              placeholder={confirmationText}
              autoComplete="off"
            />
          </Field>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            disabled={isPending || !typedConfirmed || !isValid}
            variant={destructive ? "destructive" : "default"}
          >
            {isPending ? pendingLabel : resolvedConfirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
