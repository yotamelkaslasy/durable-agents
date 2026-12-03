import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatComposerDock } from "./chat-composer-dock.tsx";
import { ChatComposer } from "./chat-composer.tsx";

describe("ChatComposer", () => {
  it("sends on Enter and keeps a newline for Shift+Enter and IME", () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    const onChange = vi.fn();
    render(<ChatComposer value="hello" onChange={onChange} onSubmit={onSubmit} />);
    const field = screen.getByRole("textbox", { name: "Message" });

    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(field, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("queues on Enter and Send while a run is live, with Stop before the send", async () => {
    const onStop = vi.fn();
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    const { rerender } = render(
      <ChatComposer
        value="hello"
        onChange={() => {}}
        onSubmit={onSubmit}
        onStop={onStop}
        running
        trailing={<button type="button">Pick</button>}
      />,
    );

    const pick = screen.getByRole("button", { name: "Pick" });
    const stop = screen.getByRole("button", { name: "Stop generating" });
    const send = screen.getByRole("button", { name: "Queue message" });
    expect(pick.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop.getAttribute("data-variant")).toBe("destructive");
    // A live run admits the text as a queued input: the send stays reachable and names
    // the queueing mode the way the reference does (its input.send.queue copy).
    expect(send.hasAttribute("disabled")).toBe(false);

    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();

    // Enter submits while the run is live; refusing it was the pre-queue behaviour.
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledOnce();

    // With no run live the same control is the plain send again, and no stop is drawn.
    rerender(
      <ChatComposer value="hello" onChange={() => {}} onSubmit={onSubmit} onStop={onStop} />,
    );
    expect(screen.queryByRole("button", { name: "Stop generating" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" }).hasAttribute("disabled")).toBe(
      false,
    );
    expect(screen.queryByRole("button", { name: "Queue message" })).toBeNull();
  });

  it("keeps the queueing send disabled while the draft is empty, even with a run live", () => {
    render(
      <ChatComposer
        value=""
        onChange={() => {}}
        onSubmit={(event) => event.preventDefault()}
        running
      />,
    );

    expect(screen.getByRole("button", { name: "Queue message" }).hasAttribute("disabled")).toBe(
      true,
    );
  });

  it("carries the dock readings in the footer row, and leaves it empty without facts", () => {
    const onSubmit = (event: { preventDefault: () => void }) => event.preventDefault();
    const { container } = render(
      <ChatComposer
        value=""
        onChange={() => {}}
        onSubmit={onSubmit}
        footer={
          <ChatComposerDock
            stats={{
              turns: 1,
              steps: 1,
              llmMs: 4_000,
              toolMs: 0,
              ttftMs: 0,
              ttftSteps: 0,
              decodeMs: 0,
              decodeTokens: 0,
            }}
            usage={{ input: 1_200, output: 300, cost: 0, costFromProvider: false }}
            usedTokens={1_200}
            contextWindow={128_000}
          />
        }
      />,
    );

    const dock = container.querySelector("[data-composer-dock]");
    expect(dock).not.toBeNull();
    expect(dock?.querySelectorAll("[data-composer-stat]").length).toBe(3);

    // A dock with no recorded facts renders no children, so the row's `:empty`
    // rule collapses it.
    const { container: blank } = render(
      <ChatComposer
        value=""
        onChange={() => {}}
        onSubmit={onSubmit}
        footer={
          <ChatComposerDock stats={undefined} usage={null} usedTokens={0} contextWindow={0} />
        }
      />,
    );
    expect(blank.querySelector("[data-composer-dock]")?.childElementCount).toBe(0);
  });
});

/** The composer is controlled; the walk needs the box to actually hold what it recalls. */
function HistoryHarness({
  history,
  initial = "",
}: {
  readonly history: readonly string[];
  readonly initial?: string;
}) {
  const [value, setValue] = useState(initial);
  return (
    <ChatComposer
      value={value}
      onChange={setValue}
      onSubmit={(event) => event.preventDefault()}
      history={history}
    />
  );
}

const box = (): HTMLTextAreaElement =>
  screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

describe("ChatComposer prompt history", () => {
  const HISTORY = ["oldest", "middle", "newest"];

  it("walks back from the newest prompt with ArrowUp and forward with ArrowDown", () => {
    render(<HistoryHarness history={HISTORY} />);

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(box().value).toBe("newest");

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(box().value).toBe("middle");

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(box().value).toBe("oldest");

    // The oldest prompt is the end of the walk, not a wrap back to the newest.
    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(box().value).toBe("oldest");

    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box().value).toBe("middle");
  });

  it("returns to the empty composer past the newest prompt", () => {
    render(<HistoryHarness history={HISTORY} />);

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    fireEvent.keyDown(box(), { key: "ArrowDown" });

    expect(box().value).toBe("");
    // With the walk over, ArrowDown has nothing to do and leaves the caret alone.
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box().value).toBe("");
  });

  it("ends the walk when the reader edits a recalled prompt", () => {
    render(<HistoryHarness history={HISTORY} />);

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    fireEvent.input(box(), { target: { value: "newest, edited" } });
    expect(box().value).toBe("newest, edited");

    // The edited words are the reader's, not a pointer into the history: the next ArrowUp belongs
    // to the caret, exactly as it does in any non-empty composer.
    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(box().value).toBe("newest, edited");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box().value).toBe("newest, edited");
  });

  it("leaves the arrows to the caret while the box holds text and no walk is running", () => {
    render(<HistoryHarness history={HISTORY} initial="half-written" />);

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(box().value).toBe("half-written");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box().value).toBe("half-written");
  });

  it("keeps the modifiers for the reader's own bindings", () => {
    render(<HistoryHarness history={HISTORY} />);

    for (const modifier of [
      { shiftKey: true },
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
    ]) {
      fireEvent.keyDown(box(), { key: "ArrowUp", ...modifier });
      expect(box().value).toBe("");
    }
  });

  it("does nothing in a session that has sent nothing", () => {
    render(<HistoryHarness history={[]} />);

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(box().value).toBe("");
  });
});
