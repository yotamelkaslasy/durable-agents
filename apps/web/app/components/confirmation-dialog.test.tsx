import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ConfirmationDialog } from "./confirmation-dialog.tsx";

function action(name: string): HTMLButtonElement {
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}

/**
 * base-ui keeps the popup mounted until its exit animation ends, which jsdom never
 * plays — so the honest read of "open" is the state attribute it publishes, not the
 * node's absence. The same rule the primitives' own dialog suite states.
 */
function isOpen(): boolean {
  const content = document.querySelector('[data-slot="alert-dialog-content"]');
  return content !== null && content.hasAttribute("data-open");
}

describe("ConfirmationDialog", () => {
  it("opens from its trigger and renders the caller's title, description and default labels", () => {
    render(
      <ConfirmationDialog
        trigger={<button type="button">Open</button>}
        title="Remove workspace?"
        description="This cannot be undone."
        onConfirm={() => {}}
      />,
    );

    expect(isOpen()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(isOpen()).toBe(true);
    expect(screen.getByText("Remove workspace?")).toBeTruthy();
    expect(screen.getByText("This cannot be undone.")).toBeTruthy();
    expect(action("Confirm")).toBeTruthy();
    expect(action("Cancel")).toBeTruthy();
  });

  it("confirms through the action without closing itself, and cancels through the close", () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ConfirmationDialog
        trigger={<button type="button">Open</button>}
        title="Remove workspace?"
        description="This cannot be undone."
        confirmLabel="Remove"
        onConfirm={onConfirm}
        onOpenChange={onOpenChange}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    fireEvent.click(action("Remove"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    // The action is not a close: the caller owns the close, exactly as the reference does.
    expect(isOpen()).toBe(true);

    fireEvent.click(action("Cancel"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false);
    expect(isOpen()).toBe(false);
  });

  it("lets a controlled caller own open: the dialog reports the change and stays as told", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <ConfirmationDialog
        open
        onOpenChange={onOpenChange}
        title="Remove workspace?"
        description="This cannot be undone."
        onConfirm={() => {}}
      />,
    );

    fireEvent.click(action("Cancel"));

    expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false);
    // Nothing here closes a dialog the caller still says is open.
    expect(isOpen()).toBe(true);

    rerender(
      <ConfirmationDialog
        open={false}
        onOpenChange={onOpenChange}
        title="Remove workspace?"
        description="This cannot be undone."
        onConfirm={() => {}}
      />,
    );
    expect(isOpen()).toBe(false);
  });

  it("gates a typed confirmation on the words, case-insensitively, and resets them on close", () => {
    render(
      <ConfirmationDialog
        trigger={<button type="button">Open</button>}
        title="Delete everything?"
        description="Type the name to continue."
        confirmationText="delete"
        confirmationLabel="Type delete to confirm"
        onConfirm={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(screen.getByText("Type delete to confirm")).toBeTruthy();
    // No confirmLabel was given, so the typed gate names its own verb.
    expect(action("Delete").disabled).toBe(true);

    const field = screen.getByPlaceholderText("delete");
    fireEvent.change(field, { target: { value: "DELETE" } });
    expect(action("Delete").disabled).toBe(false);

    fireEvent.change(field, { target: { value: "delete me" } });
    expect(action("Delete").disabled).toBe(true);

    // Closing clears the typed value, so a reopened dialog is gated again.
    fireEvent.click(action("Cancel"));
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(action("Delete").disabled).toBe(true);
  });

  it("shows the pending label and stays disabled while a confirm is in flight", () => {
    const { rerender } = render(
      <ConfirmationDialog
        open
        title="Remove workspace?"
        description="This cannot be undone."
        confirmLabel="Remove"
        isPending
        onConfirm={() => {}}
      />,
    );

    expect(action("Loading...").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();

    rerender(
      <ConfirmationDialog
        open
        title="Remove workspace?"
        description="This cannot be undone."
        confirmLabel="Remove"
        confirmationText="delete"
        isPending
        onConfirm={() => {}}
      />,
    );
    expect(action("Deleting...").disabled).toBe(true);
  });

  it("keeps the action disabled while the caller says the form is invalid", () => {
    render(
      <ConfirmationDialog
        open
        title="Remove workspace?"
        description="This cannot be undone."
        confirmLabel="Remove"
        isValid={false}
        onConfirm={() => {}}
      />,
    );

    expect(action("Remove").disabled).toBe(true);
  });

  it("renders the caller's extra fields between the description and the footer", () => {
    render(
      <ConfirmationDialog
        open
        title="Remove workspace?"
        description="This cannot be undone."
        additionalFields={<p>Also unbinds 2 sessions.</p>}
        onConfirm={() => {}}
      />,
    );

    expect(screen.getByText("Also unbinds 2 sessions.")).toBeTruthy();
  });

  it("is destructive by default and a plain button when asked", () => {
    const { rerender } = render(
      <ConfirmationDialog
        open
        title="Remove workspace?"
        description="This cannot be undone."
        onConfirm={() => {}}
      />,
    );
    expect(action("Confirm").getAttribute("data-variant")).toBe("destructive");

    rerender(
      <ConfirmationDialog
        open
        destructive={false}
        title="Remove workspace?"
        description="This cannot be undone."
        onConfirm={() => {}}
      />,
    );
    expect(action("Confirm").getAttribute("data-variant")).toBe("default");
  });
});
