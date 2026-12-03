import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "./index.ts";
import styles from "./popover.module.css";

// The exit animation never plays in jsdom; base-ui still waits one frame before
// unmounting a closed popup, so this is its own "nothing is animating" switch.
(globalThis as { BASE_UI_ANIMATIONS_DISABLED?: boolean }).BASE_UI_ANIMATIONS_DISABLED = true;

function renderPopover(): void {
  render(
    <Popover>
      <PopoverTrigger>Open</PopoverTrigger>
      <PopoverContent role="dialog" aria-label="Context">
        <PopoverHeader>
          <PopoverTitle>Context</PopoverTitle>
          <PopoverDescription>Token use.</PopoverDescription>
        </PopoverHeader>
      </PopoverContent>
    </Popover>,
  );
}

describe("PopoverContent", () => {
  it("mounts nothing until the trigger opens, then carries the shared surface", () => {
    renderPopover();
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    const content = screen.getByRole("dialog", { name: "Context" });
    expect(content.getAttribute("data-slot")).toBe("popover-content");
    // The surface material and enter/exit animation live on the primitive's `.content`
    // class; consumers add layout through `className`, never the card itself.
    expect(content.classList.contains(styles.content as string)).toBe(true);
    const positioner = content.parentElement;
    expect(positioner?.getAttribute("data-slot")).toBe("popover-positioner");
    // The popover rung rides the positioner, so a portalled card clears app surfaces.
    expect(positioner?.classList.contains(styles.positioner as string)).toBe(true);
  });

  it("opens the header, title and description slots", () => {
    renderPopover();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(document.querySelector('[data-slot="popover-header"]')).not.toBeNull();
    expect(document.querySelector('[data-slot="popover-title"]')?.textContent).toBe("Context");
    expect(document.querySelector('[data-slot="popover-description"]')?.textContent).toBe(
      "Token use.",
    );
  });

  it("closes on the second trigger press", () => {
    renderPopover();
    const trigger = screen.getByRole("button", { name: "Open" });

    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).not.toBeNull();

    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
