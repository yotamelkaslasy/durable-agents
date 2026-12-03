import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { AttachmentRail, type AttachmentRailItem } from "./index.ts";

const LABELS = { group: "Attachments", scrollLeft: "Scroll left", scrollRight: "Scroll right" };

interface Probe extends AttachmentRailItem {
  name: string;
}

/** Give the rail element a scroll geometry and a scrollBy implementation (jsdom has neither). */
function geometry(
  element: HTMLElement,
  { scrollWidth, clientWidth }: { scrollWidth: number; clientWidth: number },
) {
  Object.defineProperty(element, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(element, "clientWidth", { configurable: true, get: () => clientWidth });
  const scrollBy = vi.fn((options: { left?: number; behavior?: ScrollBehavior }) => {
    element.scrollLeft += options.left ?? 0;
  });
  Object.defineProperty(element, "scrollBy", { configurable: true, value: scrollBy });
  return scrollBy;
}

describe("AttachmentRail", () => {
  it("renders every item through the owner and names the group", () => {
    const items: Probe[] = [
      { id: "a", name: "one" },
      { id: "b", name: "two" },
    ];
    const { getByText, getByRole } = render(
      <AttachmentRail
        items={items}
        labels={LABELS}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );
    expect(getByText("one")).not.toBeNull();
    expect(getByText("two")).not.toBeNull();
    expect(getByRole("group", { name: "Attachments" })).not.toBeNull();
  });

  it("shows edge arrows only where the rail overflows, recomputed on scroll", () => {
    const items: Probe[] = [{ id: "a", name: "one" }];
    const { queryByLabelText } = render(
      <AttachmentRail
        items={items}
        labels={LABELS}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );
    expect(queryByLabelText("Scroll left")).toBeNull();
    expect(queryByLabelText("Scroll right")).toBeNull();

    // Now overflowing: the right edge exists at the start and the left one appears
    // only once the rail has been panned away from it.
    const rail = screen.getByRole("group", { name: "Attachments" });
    geometry(rail, { scrollWidth: 200, clientWidth: 100 });
    fireEvent.scroll(rail);
    expect(queryByLabelText("Scroll right")).not.toBeNull();
    expect(queryByLabelText("Scroll left")).toBeNull();

    rail.scrollLeft = 100;
    fireEvent.scroll(rail);
    expect(queryByLabelText("Scroll left")).not.toBeNull();
    expect(queryByLabelText("Scroll right")).toBeNull();
  });

  it("shows neither edge on a rail that fits", () => {
    const items: Probe[] = [{ id: "a", name: "one" }];
    const { getByRole, queryByLabelText } = render(
      <AttachmentRail
        items={items}
        labels={LABELS}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );
    const fitting = getByRole("group", { name: "Attachments" });
    geometry(fitting, { scrollWidth: 100, clientWidth: 100 });
    fireEvent.scroll(fitting);
    expect(queryByLabelText("Scroll left")).toBeNull();
    expect(queryByLabelText("Scroll right")).toBeNull();
  });

  it("consumes a vertical wheel and converts it to a clamped horizontal pan", () => {
    const items: Probe[] = [{ id: "a", name: "one" }];
    render(
      <AttachmentRail
        items={items}
        labels={LABELS}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );
    const rail = screen.getByRole("group", { name: "Attachments" });
    const scrollBy = geometry(rail, { scrollWidth: 200, clientWidth: 100 });
    const event = new WheelEvent("wheel", { deltaY: 200, deltaMode: 0, cancelable: true });
    fireEvent(rail, event);
    expect(scrollBy).toHaveBeenCalledWith({ left: 60, behavior: "auto" });
    // LINE deltas normalize to pixels
    fireEvent(rail, new WheelEvent("wheel", { deltaY: 2, deltaMode: 1, cancelable: true }));
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 32, behavior: "auto" });
  });

  it("pages by arrows with the overlap the rail keeps between pages", () => {
    const items: Probe[] = [
      { id: "a", name: "one" },
      { id: "b", name: "two" },
    ];
    render(
      <AttachmentRail
        items={items}
        labels={LABELS}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );
    const rail = screen.getByRole("group", { name: "Attachments" });
    const scrollBy = geometry(rail, { scrollWidth: 400, clientWidth: 300 });
    fireEvent.scroll(rail);
    fireEvent.click(screen.getByLabelText("Scroll right"));
    // clientWidth - 64, floored at 200.
    expect(scrollBy).toHaveBeenCalledWith({ left: 236, behavior: "smooth" });
  });

  it("a newly added item reveals the rail end while a mount over existing items keeps the start", () => {
    const { rerender } = render(
      <AttachmentRail
        items={[{ id: "a", name: "one" }]}
        labels={LABELS}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );
    const rail = screen.getByRole("group", { name: "Attachments" });
    geometry(rail, { scrollWidth: 200, clientWidth: 100 });
    // mount: no jump
    expect(rail.scrollLeft).toBe(0);
    rerender(
      <AttachmentRail
        items={[
          { id: "a", name: "one" },
          { id: "b", name: "two" },
        ]}
        labels={LABELS}
        renderItem={(item) => <span>{item.name}</span>}
      />,
    );
    expect(rail.scrollLeft).toBe(100);
  });
});
