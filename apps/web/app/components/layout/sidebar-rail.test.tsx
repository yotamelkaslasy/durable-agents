import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { AppFrame } from "./app-frame.tsx";
import { Sidebar, SidebarProvider, SidebarRail, useSidebar } from "./sidebar.tsx";

/**
 * Stands in for the session tree, which reads the sidebar's open state the same way: a width
 * drag must not touch it, or every row in the rail re-renders on every pointer move. The mock's
 * call count is the render count.
 */
const Tree = vi.fn(function Tree() {
  const { state } = useSidebar();
  return <div data-testid="tree">{state}</div>;
});

function renderRail() {
  return render(
    <SidebarProvider>
      <Sidebar>
        <Tree />
        <SidebarRail />
      </Sidebar>
    </SidebarProvider>,
  );
}

/** A seat that stands in for the right rail: it owns no sidebar state, so a rail drag owes it nothing. */
const RightbarSeat = vi.fn(function RightbarSeat() {
  return <div data-testid="rightbar" />;
});

function renderFrame() {
  return render(
    <AppFrame
      sidebar={
        <Sidebar>
          <Tree />
          <SidebarRail />
        </Sidebar>
      }
      center={<div data-testid="center" />}
      rightbar={() => <RightbarSeat />}
    />,
  );
}

function rail(): HTMLElement {
  return screen.getByRole("button", { name: "Resize Sidebar" });
}

function drag(xs: readonly number[]) {
  const target = rail();
  const first = xs[0];
  if (first === undefined) throw new Error("a drag needs at least one x");
  fireEvent.pointerDown(target, { button: 0, pointerId: 1, clientX: first });
  for (const x of xs.slice(1)) {
    fireEvent.pointerMove(target, { pointerId: 1, clientX: x });
  }
  fireEvent.pointerUp(target, { pointerId: 1, clientX: xs[xs.length - 1] });
}

beforeEach(() => {
  Tree.mockClear();
  RightbarSeat.mockClear();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  // The drag mirrors its width into the cookie the dashboard loader reads; the shared jsdom
  // keeps cookies between files, so this file drops what it wrote.
  document.cookie = "sidebar_width=; path=/; max-age=0";
});

describe("the sidebar rail's drag", () => {
  it("moves the rail without re-rendering the readers of its open state", () => {
    renderRail();
    expect(Tree).toHaveBeenCalledTimes(1);

    drag([300, 320, 340, 360]);

    // The rail moved: 280px at pointer-down plus the pointer's 60px travel.
    expect(
      document.querySelector("[data-slot='sidebar-wrapper']")?.getAttribute("style"),
    ).toContain("340px");
    expect(Tree).toHaveBeenCalledTimes(1);
  });

  it("moves the frame's other seats without re-rendering them", () => {
    renderFrame();
    expect(RightbarSeat).toHaveBeenCalledTimes(1);

    drag([300, 320, 340, 360]);

    expect(Tree).toHaveBeenCalledTimes(1);
    expect(RightbarSeat).toHaveBeenCalledTimes(1);
  });

  it("writes the width once, on release, not on every pointer move", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    renderRail();

    drag([300, 310, 320, 330, 340]);

    const widthWrites = setItem.mock.calls.filter(([key]) => key === "da-sidebar-width");
    expect(widthWrites).toEqual([["da-sidebar-width", "320px"]]);
  });
});
