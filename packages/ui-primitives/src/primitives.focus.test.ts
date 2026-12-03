import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { focusWithoutRing } from "./index.ts";

const MARKER = "data-da-automatic-focus";

const control = (): HTMLButtonElement => {
  const element = document.createElement("button");
  document.body.append(element);
  return element;
};

afterEach(() => {
  document.body.replaceChildren();
});

describe("focusWithoutRing", () => {
  it("marks the destination while the focus is automatic and drops the marker on blur", () => {
    const element = control();
    focusWithoutRing(element);

    expect(document.activeElement).toBe(element);
    expect(element.hasAttribute(MARKER)).toBe(true);

    element.blur();
    expect(element.hasAttribute(MARKER)).toBe(false);
  });

  it("keeps the marker while the user types and drops it on focus navigation", () => {
    const element = control();
    focusWithoutRing(element);

    fireEvent.keyDown(element, { key: "a" });
    fireEvent.keyDown(element, { key: "Enter" });
    expect(element.hasAttribute(MARKER)).toBe(true);

    fireEvent.keyDown(element, { key: "Tab" });
    expect(element.hasAttribute(MARKER)).toBe(false);
  });

  it("keeps the marker through an IME key and a modifier chord", () => {
    const element = control();
    focusWithoutRing(element);

    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", isComposing: true, bubbles: true }),
    );
    expect(element.hasAttribute(MARKER)).toBe(true);

    fireEvent.keyDown(element, { key: "Tab", ctrlKey: true });
    expect(element.hasAttribute(MARKER)).toBe(true);

    fireEvent.keyDown(element, { key: "ArrowDown" });
    expect(element.hasAttribute(MARKER)).toBe(false);
  });

  it("releases immediately when the destination never took focus", () => {
    const element = document.createElement("div");
    document.body.append(element);

    focusWithoutRing(element);

    expect(document.activeElement).not.toBe(element);
    expect(element.hasAttribute(MARKER)).toBe(false);
  });

  it("re-arms a second call on the same element", () => {
    const element = control();
    focusWithoutRing(element);
    focusWithoutRing(element);

    expect(element.hasAttribute(MARKER)).toBe(true);
    element.blur();
    expect(element.hasAttribute(MARKER)).toBe(false);
  });

  it("forwards the focus options", () => {
    const element = control();
    const focus = vi.spyOn(element, "focus");

    focusWithoutRing(element, { preventScroll: true });

    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });
});
