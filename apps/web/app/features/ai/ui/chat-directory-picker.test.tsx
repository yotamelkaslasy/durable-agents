import { act, fireEvent, render, screen } from "@testing-library/react";
import type { BrowseResult } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatDirectoryPicker, type ChatDirectoryPickerProps } from "./chat-directory-picker.tsx";

const HOME: BrowseResult = {
  path: "/home/you",
  entries: [
    { name: "alpha", path: "/home/you/alpha" },
    { name: "beta", path: "/home/you/beta" },
  ],
  truncated: false,
};

function result(path: string, entries: { name: string; path: string }[] = []): BrowseResult {
  return { path, entries, truncated: false };
}

function renderPicker(
  onBrowse: ChatDirectoryPickerProps["onBrowse"],
  overrides: Partial<ChatDirectoryPickerProps> = {},
) {
  const onSelect = vi.fn();
  const onOpenChange = vi.fn();
  const view = render(
    <ChatDirectoryPicker
      open
      onOpenChange={onOpenChange}
      onSelect={onSelect}
      onBrowse={onBrowse}
      {...overrides}
    />,
  );
  return { ...view, onSelect, onOpenChange };
}

/** A browse the test resolves by hand, one entry per call. */
function deferredBrowse() {
  const calls: { path: string | undefined; resolve: (value: BrowseResult) => void }[] = [];
  const onBrowse = vi.fn(
    (path?: string) =>
      new Promise<BrowseResult>((resolve) => {
        calls.push({ path, resolve });
      }),
  );
  return { onBrowse, calls };
}

describe("ChatDirectoryPicker", () => {
  it("renders nothing while it is closed", () => {
    renderPicker(async () => HOME, { open: false });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is the reference's dialog: titled, with its own close control", () => {
    renderPicker(async () => HOME);

    expect(screen.getByRole("dialog", { name: "Browse directories" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
  });

  it("lists the host's subdirectories and asks for the home directory when none is named", async () => {
    const onBrowse = vi.fn(async () => HOME);
    renderPicker(onBrowse);

    expect(await screen.findByText("alpha")).toBeTruthy();
    expect(screen.getByText("beta")).toBeTruthy();
    // The picker never invents a starting directory: the first ask omits the path.
    expect(onBrowse).toHaveBeenCalledWith(undefined);
    expect(screen.getByText("you")).toBeTruthy();
  });

  it("descends on a row click and returns the selected path", async () => {
    const onBrowse = vi.fn(async (path?: string) => (path === undefined ? HOME : result(path)));
    const { onSelect } = renderPicker(onBrowse);

    fireEvent.click(await screen.findByRole("button", { name: "alpha" }));
    expect(onBrowse).toHaveBeenLastCalledWith("/home/you/alpha");

    fireEvent.click(screen.getByRole("button", { name: "Select this directory" }));
    expect(onSelect).toHaveBeenCalledWith("/home/you/alpha");
  });

  it("offers the parent row above the root and none at it", async () => {
    const onBrowse = vi.fn(async (path?: string) =>
      path === undefined ? result("/", [{ name: "srv", path: "/srv" }]) : result(path),
    );
    renderPicker(onBrowse);

    expect(await screen.findByText("srv")).toBeTruthy();
    expect(screen.queryByRole("button", { name: ".." })).toBeNull();
  });

  it("walks up through the parent row", async () => {
    const onBrowse = vi.fn(async (path?: string) => (path === undefined ? HOME : result(path)));
    renderPicker(onBrowse, { startPath: "/home/you" });

    fireEvent.click(await screen.findByRole("button", { name: ".." }));
    expect(onBrowse).toHaveBeenLastCalledWith("/home");
  });

  it("renders the host's refusal as text rather than an empty listing", async () => {
    const onBrowse = vi.fn(async () => {
      throw new Error("Cannot read /root: permission denied");
    });
    renderPicker(onBrowse);

    expect(await screen.findByText("Cannot read /root: permission denied")).toBeTruthy();
    expect(screen.queryByText("No subdirectories")).toBeNull();
  });

  it("states an empty directory instead of a blank body", async () => {
    renderPicker(async () => result("/home/you"));

    expect(await screen.findByText("No subdirectories")).toBeTruthy();
  });

  it("drops a superseded answer: it never paints and is not an error", async () => {
    const { onBrowse, calls } = deferredBrowse();
    renderPicker(onBrowse, { startPath: "/home/you" });

    // The first directory is still out when the reader walks up one level.
    fireEvent.click(screen.getByRole("button", { name: ".." }));
    expect(calls.map((call) => call.path)).toEqual(["/home/you", "/home"]);

    // The superseded answer lands late: it must not paint and must not read as a failure.
    await act(async () => {
      calls[0]?.resolve(result("/home/you", [{ name: "alpha", path: "/home/you/alpha" }]));
    });
    expect(screen.queryByText("alpha")).toBeNull();
    expect(screen.queryByText(/permission denied/)).toBeNull();
    expect(document.querySelector("[data-landing-frame]")).toBeNull();

    await act(async () => {
      calls[1]?.resolve(result("/home", [{ name: "you", path: "/home/you" }]));
    });
    expect(await screen.findByText("you")).toBeTruthy();
    expect(screen.queryByText("alpha")).toBeNull();
  });

  it("carries the previous frame through the landing window instead of blanking", async () => {
    const onBrowse = vi.fn(async (path?: string) => {
      if (path === undefined) return HOME;
      return await new Promise<BrowseResult>(() => {});
    });
    renderPicker(onBrowse);

    fireEvent.click(await screen.findByRole("button", { name: "alpha" }));

    const landing = document.querySelector("[data-landing-frame]");
    expect(landing?.textContent).toContain("alpha");
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.queryByText("No subdirectories")).toBeNull();
  });

  it("gates a slow scan instead of showing an empty directory", async () => {
    const onBrowse = vi.fn(async (path?: string) => {
      if (path === undefined) return HOME;
      return await new Promise<BrowseResult>(() => {});
    });
    renderPicker(onBrowse);

    fireEvent.click(await screen.findByRole("button", { name: "alpha" }));

    expect(
      await screen.findByText("Still scanning this directory…", {}, { timeout: 2000 }),
    ).toBeTruthy();
    expect(document.querySelector("[data-scan-gated]")).not.toBeNull();
    expect(screen.queryByText("No subdirectories")).toBeNull();
  });

  it("closes on Cancel", async () => {
    const { onOpenChange } = renderPicker(async () => HOME);

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("closes on the dialog's own close control", async () => {
    const { onOpenChange } = renderPicker(async () => HOME);

    await screen.findByText("alpha");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    // base-ui's own dismissals report who closed the dialog as a second argument.
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it("closes on Escape", async () => {
    const { onOpenChange } = renderPicker(async () => HOME);

    await screen.findByText("alpha");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it("closes on the scrim", async () => {
    const { onOpenChange } = renderPicker(async () => HOME);

    await screen.findByText("alpha");
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    expect(overlay).not.toBeNull();
    // base-ui's sloppy outside-press: the press starts on the scrim and the click settles it.
    fireEvent.pointerDown(overlay as Element);
    fireEvent.click(overlay as Element);
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it("navigates from a breadcrumb", async () => {
    const onBrowse = vi.fn(async (path?: string) => (path === undefined ? HOME : result(path)));
    renderPicker(onBrowse);

    fireEvent.click(await screen.findByRole("button", { name: "alpha" }));
    fireEvent.click(await screen.findByRole("button", { name: "home" }));
    expect(onBrowse).toHaveBeenLastCalledWith("/home");
  });
});
