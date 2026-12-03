import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./index.ts";

/** The confirmation dialog's own composition, as its consumer writes it. */
function Confirmation({
  onOpenChange,
  onConfirm,
}: {
  onOpenChange?: (open: boolean) => void;
  onConfirm?: () => void;
}) {
  return (
    <AlertDialog {...(onOpenChange === undefined ? {} : { onOpenChange })}>
      <AlertDialogTrigger>Remove</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia>
            <span aria-hidden="true">!</span>
          </AlertDialogMedia>
          <AlertDialogTitle>Remove workspace?</AlertDialogTitle>
          <AlertDialogDescription>This cannot be undone.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            Remove
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

describe("AlertDialog", () => {
  it("mounts nothing until the trigger opens it, then carries the alertdialog role", () => {
    render(<Confirmation />);

    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.getAttribute("data-slot")).toBe("alert-dialog-content");
    expect(screen.getByText("Remove workspace?")).toBeTruthy();
    expect(screen.getByText("This cannot be undone.")).toBeTruthy();
    expect(document.querySelector('[data-slot="alert-dialog-media"]')).not.toBeNull();
  });

  it("closes from the footer's cancel button", () => {
    const onOpenChange = vi.fn();
    render(
      <AlertDialog defaultOpen onOpenChange={onOpenChange}>
        <AlertDialogContent>
          <AlertDialogTitle>Confirm</AlertDialogTitle>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );

    expect(screen.getByRole("alertdialog")).toBeTruthy();
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel.getAttribute("data-slot")).toBe("alert-dialog-cancel");
    fireEvent.click(cancel);
    // The unmount waits on the exit animation, which jsdom never plays, so the
    // honest assertion is the state change the control drives.
    expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false);
  });

  it("keeps the destructive action inside the caller's control", () => {
    const onConfirm = vi.fn();
    render(
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogTitle>Confirm</AlertDialogTitle>
          <AlertDialogFooter>
            <AlertDialogAction variant="destructive" onClick={onConfirm}>
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );

    const action = screen.getByRole("button", { name: "Remove" });
    expect(action.getAttribute("data-slot")).toBe("alert-dialog-action");
    expect(action.getAttribute("data-variant")).toBe("destructive");
    fireEvent.click(action);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // The action is a Button, not a Close: the caller closes the dialog on success.
    expect(screen.getByRole("alertdialog")).toBeTruthy();
  });

  it("publishes size and padding for the sheet", () => {
    render(
      <AlertDialog defaultOpen>
        <AlertDialogContent size="sm" padding="first-child">
          <AlertDialogTitle>Confirm</AlertDialogTitle>
        </AlertDialogContent>
      </AlertDialog>,
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.getAttribute("data-size")).toBe("sm");
    expect(dialog.getAttribute("data-padding")).toBe("first-child");
  });

  it("defaults to the default size and content padding", () => {
    render(
      <AlertDialog defaultOpen>
        <AlertDialogContent>
          <AlertDialogTitle>Confirm</AlertDialogTitle>
        </AlertDialogContent>
      </AlertDialog>,
    );

    const dialog = screen.getByRole("alertdialog");
    expect(dialog.getAttribute("data-size")).toBe("default");
    expect(dialog.getAttribute("data-padding")).toBe("content");
  });
});
