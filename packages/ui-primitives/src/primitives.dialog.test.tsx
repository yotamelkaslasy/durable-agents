import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./index.ts";

/** The scrim the content renders under its popup. */
const scrim = (): Element => {
  const overlay = document.querySelector('[data-slot="dialog-overlay"]');
  expect(overlay).not.toBeNull();
  return overlay as Element;
};

describe("Dialog", () => {
  it("mounts nothing until the trigger opens it, then is labelled by its title", () => {
    render(
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent closeLabel="Close dialog">
          <DialogHeader>
            <DialogTitle>Rename workspace</DialogTitle>
            <DialogDescription>Pick a name teammates will recognize.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    // The accessible name reaches the dialog through base-ui's aria-labelledby,
    // so the title is the name rather than another node beside it.
    const dialog = screen.getByRole("dialog", { name: "Rename workspace" });
    expect(dialog.getAttribute("data-slot")).toBe("dialog-content");
    expect(screen.getByText("Pick a name teammates will recognize.")).toBeTruthy();
    // The icon-only close button carries the caller's label, not the primitive's.
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeTruthy();
  });

  it("asks to close from the built-in close button", () => {
    // The unmount waits on the exit animation, which jsdom never plays, so the
    // honest assertion is the state change the button drives.
    const onOpenChange = vi.fn();
    render(
      <Dialog defaultOpen onOpenChange={onOpenChange}>
        <DialogContent closeLabel="Dismiss">
          <DialogTitle>Confirm</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it("closes on Escape", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog defaultOpen onOpenChange={onOpenChange}>
        <DialogContent closeLabel="Dismiss">
          <DialogTitle>Confirm</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
    // A control key is not a dismissal.
    fireEvent.keyDown(document, { key: "Tab" });
    expect(onOpenChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false);
  });

  it("closes on a press through the scrim", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog defaultOpen onOpenChange={onOpenChange}>
        <DialogContent closeLabel="Dismiss">
          <DialogTitle>Confirm</DialogTitle>
        </DialogContent>
      </Dialog>,
    );

    // A press inside the popup is not a dismissal.
    fireEvent.pointerDown(screen.getByRole("dialog"));
    fireEvent.mouseDown(screen.getByRole("dialog"));
    fireEvent.click(screen.getByRole("dialog"));
    expect(onOpenChange).not.toHaveBeenCalled();

    // A press outside the popup: the scrim sits under it, and base-ui dismisses on
    // the press-then-click pair, not on the click alone.
    const overlay = scrim();
    fireEvent.pointerDown(overlay);
    fireEvent.mouseDown(overlay);
    fireEvent.click(overlay);
    expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false);
  });

  it("renders the caller's own close control when the built-in one is off", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog defaultOpen onOpenChange={onOpenChange}>
        <DialogContent showCloseButton={false}>
          <DialogTitle>Confirm</DialogTitle>
          <DialogFooter showCloseButton closeLabel="Cancel">
            <button type="button">Save</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    // No built-in close button, so no icon-only control and no invented label.
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    // The footer's own close button is labelled with the caller's copy.
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it("closes from a caller-rendered DialogClose", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog defaultOpen onOpenChange={onOpenChange}>
        <DialogContent showCloseButton={false}>
          <DialogTitle>Confirm</DialogTitle>
          <DialogClose>Not now</DialogClose>
        </DialogContent>
      </Dialog>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });
});
