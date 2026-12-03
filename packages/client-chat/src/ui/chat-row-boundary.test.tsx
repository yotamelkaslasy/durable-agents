import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ChatRowBoundary,
  isTransientRenderError,
  MAX_TRANSIENT_RETRIES,
} from "./chat-row-boundary.tsx";

/** A row renderer that always throws the given message. */
function Bomb({ message }: { message: string }): never {
  throw new Error(message);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ChatRowBoundary", () => {
  it("contains a throwing row to its turn and keeps its siblings", () => {
    render(
      <div>
        <p>before the row</p>
        <ChatRowBoundary turn={2} resetKey="2:u1:pi.user,a1:pi.assistant">
          <Bomb message="row exploded" />
        </ChatRowBoundary>
        <p>after the row</p>
      </div>,
    );

    expect(screen.getByText("before the row")).toBeTruthy();
    expect(screen.getByText("after the row")).toBeTruthy();
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Turn 2 could not be displayed.");
    expect(alert.textContent).toContain("row exploded");
  });

  it("names the conversation, not Turn 0, when the row precedes the first turn", () => {
    render(
      <ChatRowBoundary turn={0} resetKey="0:a1:pi.assistant">
        <Bomb message="early row" />
      </ChatRowBoundary>,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "This part of the conversation could not be displayed.",
    );
  });

  it("retries a transient module-load failure and recovers", async () => {
    vi.useFakeTimers();
    let fail = true;
    function Flaky() {
      if (fail) throw new Error("Failed to fetch dynamically imported module: /chunk.js");
      return <p>chunk loaded</p>;
    }
    render(
      <ChatRowBoundary turn={1} resetKey="1:u1:pi.user">
        <Flaky />
      </ChatRowBoundary>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();

    fail = false;
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("chunk loaded")).toBeTruthy();
  });

  it("gives up after the reference's five transient retries", async () => {
    vi.useFakeTimers();
    render(
      <ChatRowBoundary turn={1} resetKey="1:u1:pi.user">
        <Bomb message="Importing a module script failed." />
      </ChatRowBoundary>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();

    // Each retry re-renders, throws and schedules the next one; after the budget the
    // fallback stands with no timer pending.
    for (let attempt = 0; attempt < MAX_TRANSIENT_RETRIES + 1; attempt += 1) {
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
    }
    expect(screen.getByRole("alert").textContent).toContain("Turn 1 could not be displayed.");
  });

  it("does not retry a deterministic render error", async () => {
    vi.useFakeTimers();
    render(
      <ChatRowBoundary turn={1} resetKey="1:u1:pi.user">
        <Bomb message="a broken row" />
      </ChatRowBoundary>,
    );
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("alert").textContent).toContain("a broken row");
  });

  it("clears the error when the turn's structure changes", () => {
    let fail = true;
    function Flaky() {
      if (fail) throw new Error("a broken row");
      return <p>the fixed row</p>;
    }
    const { rerender } = render(
      <ChatRowBoundary turn={1} resetKey="1:u1:pi.user">
        <Flaky />
      </ChatRowBoundary>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();

    fail = false;
    // A new entry in the turn changes the structural signature; the same streamed text
    // would not.
    rerender(
      <ChatRowBoundary turn={1} resetKey="1:u1:pi.user,a1:pi.assistant">
        <Flaky />
      </ChatRowBoundary>,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("the fixed row")).toBeTruthy();
  });

  it("recognises only the browser's module-load failure as transient", () => {
    expect(isTransientRenderError(new Error("ChunkLoadError: Loading chunk 4 failed."))).toBe(true);
    expect(
      isTransientRenderError(new Error("error loading dynamically imported module: /a.js")),
    ).toBe(true);
    expect(isTransientRenderError(new Error("a malformed row"))).toBe(false);
    expect(isTransientRenderError("ChunkLoadError")).toBe(false);
  });
});
