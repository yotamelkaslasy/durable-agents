import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { PermissionView } from "@durable-agents/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ChatPermissionModeChip } from "./chat-permission-mode-chip.tsx";

const permission: PermissionView = {
  preset: "auto",
  presets: [
    {
      key: "read-only",
      label: "Read-only",
      description:
        "Read files and list the workspace. Write, edit, shell commands and terminal control are refused.",
    },
    {
      key: "ask",
      label: "Ask",
      description:
        "Write, edit, shell commands and terminal control wait for your approval before they run.",
    },
    {
      key: "auto",
      label: "Auto",
      description: "Every installed tool runs without asking. The default.",
    },
  ],
  source: "default",
};

beforeEach(() => {
  // base-ui waits one animation frame before unmounting a closed popup, and jsdom runs none.
  (globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderChip(props: Partial<ComponentProps<typeof ChatPermissionModeChip>> = {}) {
  return render(
    <ChatPermissionModeChip permission={permission} onSelectPreset={vi.fn()} {...props} />,
  );
}

describe("ChatPermissionModeChip", () => {
  it("renders nothing for old data with no permission view", () => {
    const { container } = render(<ChatPermissionModeChip onSelectPreset={vi.fn()} />);

    expect(container.firstChild).toBeNull();
  });

  it("names the host's preset and provenance, and carries the wire facts as data", () => {
    renderChip();
    const trigger = screen.getByRole("button", {
      name: "Permissions: Auto (default). Change permissions",
    });

    expect(trigger.getAttribute("data-permission-preset")).toBe("auto");
    expect(trigger.getAttribute("data-permission-source")).toBe("default");
    expect(trigger.textContent).toContain("Auto");
    // No policy fact exists on this host's wire, so no policy attribute is invented.
    expect(trigger.hasAttribute("data-permission-policy")).toBe(false);
  });

  it("opens the reference popover shell with every host-written preset and the selected state", () => {
    renderChip({
      permission: { ...permission, preset: "ask", source: "session" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Permissions: Ask (session). Change permissions",
      }),
    );

    expect(screen.getByLabelText("Permissions")).toBeTruthy();
    expect(screen.getByText("Permission presets")).toBeTruthy();
    expect(screen.getByText("Provenance: session")).toBeTruthy();
    // The list is the host's catalogue, label and description verbatim. A preset
    // label can also sit on the open trigger, so labels are counted rather than
    // required to be unique.
    for (const preset of permission.presets) {
      expect(screen.getAllByText(preset.label).length).toBeGreaterThan(0);
      expect(screen.getAllByText(preset.description).length).toBe(1);
    }
    expect((screen.getByRole("radio", { name: /Ask/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("radio", { name: /Auto/ }) as HTMLInputElement).checked).toBe(false);
  });

  it("sends the selected preset through the caller, shows Applying… while it is in flight, then closes", async () => {
    let settle: () => void = () => {};
    const onSelectPreset = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    renderChip({ onSelectPreset });

    fireEvent.click(
      screen.getByRole("button", { name: "Permissions: Auto (default). Change permissions" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Read-only/ }));

    expect(onSelectPreset).toHaveBeenCalledWith("read-only");
    expect(screen.getByRole("status").textContent).toBe("Applying…");

    await act(async () => {
      settle();
    });

    await waitFor(() => expect(screen.queryByRole("radio")).toBeNull());
    // The trigger is selectable again once the command settled.
    expect(
      (
        screen.getByRole("button", {
          name: "Permissions: Auto (default). Change permissions",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("keeps the applying state until a refused command settles", async () => {
    let fail: () => void = () => {};
    const onSelectPreset = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = () => reject(new Error("refused"));
        }),
    );
    renderChip({ onSelectPreset });

    fireEvent.click(
      screen.getByRole("button", { name: "Permissions: Auto (default). Change permissions" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /Ask/ }));
    expect(screen.getByRole("status")).toBeTruthy();

    await act(async () => {
      fail();
    });

    await waitFor(() => expect(screen.queryByRole("radio")).toBeNull());
  });

  it("does not open while disabled", () => {
    renderChip({ disabled: true });

    fireEvent.click(
      screen.getByRole("button", { name: "Permissions: Auto (default). Change permissions" }),
    );

    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("keeps the reference popup measurements", () => {
    const sheet = readFileSync(
      join(import.meta.dirname, "chat-permission-mode-chip.module.css"),
      "utf8",
    );
    expect(sheet).toContain("width: min(100vw - 2rem, 24rem)");
    expect(sheet).toContain("max-height: min(344px, var(--available-height, 344px))");
    expect(sheet).toContain("width: 0.875rem");
    expect(sheet).toContain("height: 0.875rem");
    expect(sheet).toContain("@container (max-width: 750px)");
  });
});
