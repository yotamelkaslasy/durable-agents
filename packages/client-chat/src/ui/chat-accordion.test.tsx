import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useTranscriptDisclosureStore } from "@durable-agents/client-store";
import { ChatAccordion } from "./chat-accordion.tsx";

function bodyOf(container: HTMLElement): HTMLDivElement | null {
  return container.querySelector<HTMLDivElement>("[data-body-indent]");
}

/** The row's one toggle target, addressed by the hook the sheets and suites share. */
function rowOf(container: HTMLElement): HTMLElement {
  const row = container.querySelector<HTMLElement>("[data-disclosure-row]");
  if (row === null) throw new Error("the row has no toggle target");
  return row;
}

describe("ChatAccordion", () => {
  beforeEach(() => {
    useTranscriptDisclosureStore.getState().clear();
  });

  it("keeps a closed row unmounted unless the row opted into find", () => {
    const { container } = render(
      <ChatAccordion trigger={<span>Think</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );

    expect(screen.queryByText("body text")).toBeNull();
    expect(bodyOf(container)).toBeNull();
    expect(rowOf(container).hasAttribute("aria-controls")).toBe(false);
  });

  it("keeps a closed findable body mounted under hidden=until-found", () => {
    const { container } = render(
      <ChatAccordion findable trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );

    const body = bodyOf(container);
    expect(body?.getAttribute("hidden")).toBe("until-found");
    expect(rowOf(container).getAttribute("aria-controls")).toBe(body?.id);
    expect(rowOf(container).getAttribute("aria-expanded")).toBe("false");
  });

  it("opens on a beforematch the browser dispatches into it", () => {
    const { container } = render(
      <ChatAccordion findable trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );
    const body = bodyOf(container);

    if (body !== null) fireEvent(body, new Event("beforematch"));

    expect(rowOf(container).getAttribute("aria-expanded")).toBe("true");
    expect(bodyOf(container)?.hasAttribute("hidden")).toBe(false);
  });

  it("reveals instead of hiding when the collapse would hide the focused element", () => {
    const { container } = render(
      <ChatAccordion findable trigger={<span>Process</span>}>
        <button type="button">inside</button>
      </ChatAccordion>,
    );
    fireEvent.click(rowOf(container));
    screen.getByRole("button", { name: "inside" }).focus();

    fireEvent.click(rowOf(container));

    expect(rowOf(container).getAttribute("aria-expanded")).toBe("true");
    expect(bodyOf(container)?.hasAttribute("hidden")).toBe(false);
  });

  it("hides a collapse whose body holds no focus", () => {
    const { container } = render(
      <ChatAccordion findable trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );
    fireEvent.click(rowOf(container));
    expect(bodyOf(container)?.hasAttribute("hidden")).toBe(false);

    fireEvent.click(rowOf(container));

    expect(bodyOf(container)?.getAttribute("hidden")).toBe("until-found");
  });

  it("makes the row a role=button target in the tab order", () => {
    const { container } = render(
      <ChatAccordion trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );
    const row = rowOf(container);

    expect(row.getAttribute("role")).toBe("button");
    expect(row.getAttribute("tabindex")).toBe("0");
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(row.hasAttribute("aria-disabled")).toBe(false);
  });

  it("toggles on Enter and on Space, which a div does not do by itself", () => {
    const { container } = render(
      <ChatAccordion trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );
    const row = rowOf(container);

    fireEvent.keyDown(row, { key: "Enter" });
    expect(row.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(row, { key: " " });
    expect(row.getAttribute("aria-expanded")).toBe("false");

    // The scrollport's keys are not the row's: they must not toggle it.
    fireEvent.keyDown(row, { key: "ArrowDown" });
    expect(row.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the accessory outside the toggle target, so its click cannot toggle", () => {
    const { container } = render(
      <ChatAccordion
        accessory={<button type="button">Copy path</button>}
        trigger={<span>Process</span>}
      >
        <p>body text</p>
      </ChatAccordion>,
    );
    const row = rowOf(container);
    const accessory = screen.getByRole("button", { name: "Copy path" });

    expect(row.contains(accessory)).toBe(false);
    expect(container.querySelector("[data-has-accessory]")).toBeTruthy();

    fireEvent.click(accessory);

    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("body text")).toBeNull();
  });

  it("holds no interactive descendant inside its toggle target", () => {
    const { container } = render(
      <ChatAccordion
        findable
        accessory={<button type="button">Copy path</button>}
        trigger={<span>Process</span>}
      >
        <p>body text</p>
        <button type="button">inside</button>
      </ChatAccordion>,
    );
    const row = rowOf(container);

    // The body is a sibling of the target, not its child, so its own controls are legal.
    for (const selector of ["[role='button']", "[role='link']", "button", "a", "input"]) {
      expect(row.querySelector(selector)).toBeNull();
    }
  });

  it("renders a forced-open row as an aria-disabled trigger that reports itself expanded", () => {
    const { container } = render(
      <ChatAccordion forceOpen icon={<span data-testid="glyph" />} trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );
    const row = rowOf(container);

    expect(row.getAttribute("aria-disabled")).toBe("true");
    // A control that cannot be operated leaves the tab order instead of doing nothing.
    expect(row.getAttribute("tabindex")).toBe("-1");
    expect(row.getAttribute("aria-expanded")).toBe("true");
    // An open row shows the caret in place of the kind glyph.
    expect(container.querySelector('[data-testid="glyph"]')).toBeNull();

    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
  });

  it("brings a persisted row back the way the reader left it", () => {
    const row = (): ReactNode => (
      <ChatAccordion persistKey="turn:1" trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>
    );
    const first = render(row());
    fireEvent.click(rowOf(first.container));
    expect(useTranscriptDisclosureStore.getState().openByKey["turn:1"]).toBe(true);
    first.unmount();

    const second = render(row());

    expect(rowOf(second.container).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("body text")).toBeTruthy();
  });

  it("keeps a persisted row closed once the reader closes it", () => {
    const { container, unmount } = render(
      <ChatAccordion persistKey="turn:1" trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );
    fireEvent.click(rowOf(container));
    fireEvent.click(rowOf(container));
    expect(useTranscriptDisclosureStore.getState().openByKey["turn:1"]).toBe(false);
    unmount();

    const second = render(
      <ChatAccordion persistKey="turn:1" trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );

    expect(rowOf(second.container).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("body text")).toBeNull();
  });

  it("renders a controlled row from its owner and never writes the store", () => {
    const onOpenChange = vi.fn();
    const { container } = render(
      <ChatAccordion
        persistKey="turn:1"
        open={false}
        onOpenChange={onOpenChange}
        trigger={<span>Process</span>}
      >
        <p>body text</p>
      </ChatAccordion>,
    );

    fireEvent.click(rowOf(container));

    // The owner decides: the row reports the next value and renders what it was given.
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(rowOf(container).getAttribute("aria-expanded")).toBe("false");
    expect(useTranscriptDisclosureStore.getState().openByKey["turn:1"]).toBeUndefined();
  });

  it("renders an open controlled row as open", () => {
    const { container } = render(
      <ChatAccordion open trigger={<span>Process</span>}>
        <p>body text</p>
      </ChatAccordion>,
    );

    expect(rowOf(container).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("body text")).toBeTruthy();
  });
});
