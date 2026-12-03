import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ChatCodeModeEvents, type CodeModeEvent } from "./chat-code-mode-events.tsx";

/**
 * Code Mode's activity rows, ported from the reference's
 * `ui/chat-code-mode-events.test.tsx`. The reference's durability block is **not** ported: it
 * pinned a Zustand store's cap and LRU, and this host publishes no such store — the events are
 * a prop, adapted from the host's live nested calls. The rendering cases all apply, because
 * the component renders whatever producer hands it.
 */

const run: readonly CodeModeEvent[] = [
  { type: "code_mode:external_call", message: "read({path})" },
  { type: "code_mode:external_result", message: "read → ok" },
  { type: "code_mode:external_error", message: "edit: denied by policy" },
];

describe("ChatCodeModeEvents", () => {
  it("folds the run into one disclosure headed by its step count", () => {
    render(<ChatCodeModeEvents events={run} />);

    const trigger = screen.getByRole("button", { name: /Code Mode/ });
    expect(trigger.textContent).toContain("Code Mode");
    expect(trigger.textContent).toContain("3 steps");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("names each event by its own kind, in order", () => {
    const { container } = render(<ChatCodeModeEvents events={run} />);
    fireEvent.click(screen.getByRole("button", { name: /Code Mode/ }));

    const kinds = [...container.querySelectorAll("li")].map(
      (row) => row.querySelector("span:nth-of-type(2)")?.textContent,
    );
    expect(kinds).toEqual(["Call", "Result", "Error"]);
    expect(container.textContent).toContain("edit: denied by policy");
  });

  it("reads the run's state from its last event", () => {
    const { container, unmount } = render(
      <ChatCodeModeEvents events={[{ type: "code_mode:external_call", message: "read" }]} />,
    );
    expect(container.textContent).toContain("Call");
    unmount();

    // The reference derives the header's word from `runState`, the last event's kind.
    const errored = render(
      <ChatCodeModeEvents
        events={[
          { type: "code_mode:external_call", message: "read" },
          { type: "code_mode:external_error", message: "boom" },
        ]}
      />,
    );
    expect(errored.container.textContent).toContain("Error");
  });

  it("says one step for a single event, and the count otherwise", () => {
    const { container, unmount } = render(
      <ChatCodeModeEvents events={[{ type: "code_mode:external_call", message: "read" }]} />,
    );
    expect(container.textContent).toContain("1 step");
    unmount();

    render(<ChatCodeModeEvents events={run} />);
    expect(screen.getByRole("button", { name: /Code Mode/ }).textContent).toContain("3 steps");
  });

  it("renders nothing at all for a run with no events", () => {
    const { container } = render(<ChatCodeModeEvents events={[]} />);

    expect(container.firstChild).toBeNull();
    expect(screen.queryByLabelText("Code Mode activity")).toBeNull();
  });

  it("keeps the event list live and bounded, so a chatty program cannot own the panel", () => {
    const { container } = render(<ChatCodeModeEvents events={run} />);
    fireEvent.click(screen.getByRole("button", { name: /Code Mode/ }));

    const list = container.querySelector("ol");
    expect(list?.getAttribute("aria-live")).toBe("polite");
    expect(list?.getAttribute("aria-relevant")).toBe("additions text");
    expect(screen.getByLabelText("Code Mode activity")).toBeTruthy();
  });
});
