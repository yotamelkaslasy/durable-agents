import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { SessionQueueItemView } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatQueueDock } from "./chat-queue-dock.tsx";

const ROW: SessionQueueItemView = { id: "q1", mode: "followUp", text: "first queued line" };
const SECOND: SessionQueueItemView = { id: "q2", mode: "steer", text: "second queued line" };

type DockProps = ComponentProps<typeof ChatQueueDock>;

function dock(props: Partial<DockProps> = {}) {
  return render(
    <ChatQueueDock running={false} onUpdate={async () => {}} onError={() => {}} {...props} />,
  );
}

const action = (name: string): HTMLButtonElement =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

describe("ChatQueueDock", () => {
  it("draws nothing while the queue is empty", () => {
    const { container } = dock();
    expect(container.firstChild).toBeNull();

    const empty = dock({ queue: [], pending: [] });
    expect(empty.container.firstChild).toBeNull();
  });

  it("seats host stopped inputs separately when the live queue is empty", () => {
    const onResubmit = vi.fn();
    const view = dock({
      recovered: {
        page: {
          items: [{ id: "7", text: "archived preview", attachmentCount: 2, source: "recovery" }],
          total: 1,
        },
        olderPage: false,
        busy: null,
        disabled: false,
        onResubmit,
        onLoadOlder: vi.fn(),
        onShowNewest: vi.fn(),
      },
    });
    expect(view.container.querySelector("[data-queue-dock]")).toBeNull();
    expect(screen.getByRole("region", { name: "Stopped during recovery" })).toBeTruthy();
    fireEvent.click(action("Resubmit stopped input 7"));
    expect(onResubmit).toHaveBeenCalledExactlyOnceWith("7");
  });

  it("renders a single row directly, with no count header", () => {
    dock({ queue: [ROW] });

    expect(screen.queryByRole("button", { name: /queued messages/ })).toBeNull();
    expect(screen.getByText("first queued line")).toBeTruthy();
    // A single row carries its own queue glyph and its three actions.
    expect(action("Edit queued message")).toBeTruthy();
    expect(action("Remove queued message")).toBeTruthy();
    expect(action("Steer queued message")).toBeTruthy();
  });

  it("collapses several rows under the count header and expands them from it", () => {
    const { container } = dock({ queue: [ROW, SECOND] });

    const header = action("2 queued messages");
    expect(header.getAttribute("aria-expanded")).toBe("false");
    // The reference hides the list until the header is expanded.
    expect(screen.queryByText("first queued line")).toBeNull();
    expect(container.querySelectorAll("li")).toHaveLength(0);

    fireEvent.click(header);

    expect(action("2 queued messages").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("first queued line")).toBeTruthy();
    expect(screen.getByText("second queued line")).toBeTruthy();
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("saves an inline edit through updateQueue and cancels it with Escape", async () => {
    const onUpdate = vi.fn(async () => {});
    dock({ queue: [ROW], running: true, onUpdate });

    fireEvent.click(action("Edit queued message"));
    const editor = screen.getByRole("textbox", {
      name: "Edit queued message",
    }) as HTMLTextAreaElement;
    expect(editor.value).toBe("first queued line");

    fireEvent.change(editor, { target: { value: "revised line" } });
    await act(async () => {
      fireEvent.click(action("Save queued message"));
    });

    expect(onUpdate).toHaveBeenCalledExactlyOnceWith("q1", { kind: "edit", text: "revised line" });
    expect(screen.queryByRole("textbox", { name: "Edit queued message" })).toBeNull();

    // Escape leaves the row's text untouched and calls no write.
    fireEvent.click(action("Edit queued message"));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit queued message" }), {
      target: { value: "discarded" },
    });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Edit queued message" }), {
      key: "Escape",
    });
    expect(screen.queryByRole("textbox", { name: "Edit queued message" })).toBeNull();
    expect(screen.getByText("first queued line")).toBeTruthy();
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("removes a row, and states upstream's failure copy when the host refuses", async () => {
    const onUpdate = vi.fn(async () => {});
    const onError = vi.fn();
    const view = dock({ queue: [ROW], running: true, onUpdate, onError });

    await act(async () => {
      fireEvent.click(action("Remove queued message"));
    });
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith("q1", { kind: "remove" });
    view.unmount();

    const failing = vi.fn(async () => {
      throw new Error("queue-item-not-found");
    });
    const onFailedError = vi.fn();
    dock({ queue: [ROW], running: true, onUpdate: failing, onError: onFailedError });
    await act(async () => {
      fireEvent.click(action("Remove queued message"));
    });
    expect(onFailedError).toHaveBeenCalledExactlyOnceWith(
      "Removal failed: this message may have already started sending.",
    );
  });

  it("states each action's own failure copy and keeps an edited row open", async () => {
    const failing = vi.fn(async () => {
      throw new Error("queue-item-not-found");
    });

    const steerError = vi.fn();
    const steerView = dock({ queue: [ROW], running: true, onUpdate: failing, onError: steerError });
    await act(async () => {
      fireEvent.click(action("Steer queued message"));
    });
    expect(steerError).toHaveBeenCalledExactlyOnceWith("Steering failed. Try again.");
    steerView.unmount();

    // A refused edit leaves the inline editor open so the reader keeps their text.
    const onError = vi.fn();
    dock({ queue: [ROW], running: true, onUpdate: failing, onError });
    fireEvent.click(action("Edit queued message"));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit queued message" }), {
      target: { value: "edited line" },
    });
    await act(async () => {
      fireEvent.click(action("Save queued message"));
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      "Edit failed: this message may have already started sending.",
    );
    expect(screen.getByRole("textbox", { name: "Edit queued message" })).toBeTruthy();
  });

  it("offers steer only while a run is live, with the reference's unavailable title", async () => {
    const onUpdate = vi.fn(async () => {});
    const view = dock({ queue: [ROW], running: false, onUpdate });

    const idle = action("Steer queued message");
    expect(idle.disabled).toBe(true);
    expect(idle.getAttribute("title")).toBe(
      "Steering is available only while the agent is running",
    );

    view.rerender(<ChatQueueDock running onUpdate={onUpdate} onError={() => {}} queue={[ROW]} />);
    const live = action("Steer queued message");
    expect(live.disabled).toBe(false);
    expect(live.getAttribute("title")).toBeNull();

    await act(async () => {
      fireEvent.click(live);
    });
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith("q1", { kind: "steer" });
  });

  it("marks a row the wire cannot preview and refuses to edit it", () => {
    dock({ queue: [{ ...ROW, attachments: 2 }], running: true });

    expect(screen.getByLabelText("2 attachments").textContent).toBe("2 attachments");
    const edit = action("Edit queued message");
    expect(edit.disabled).toBe(true);
    expect(edit.getAttribute("title")).toBe(
      "Contains non-text content; editing is not supported yet",
    );
  });

  it("echoes a pending submission as Sending… with disabled actions and its file names", () => {
    const { container } = dock({
      running: true,
      pending: [
        { id: "submission-1", text: "queued while busy", attachments: ["notes.txt", "a.md"] },
      ],
    });

    const row = container.querySelector("[data-submission-echo]");
    expect(row).not.toBeNull();
    const echo = row as HTMLElement;
    expect(within(echo).getByText("queued while busy")).toBeTruthy();
    expect(within(echo).getByRole("status").textContent).toBe("Sending…");
    expect(within(echo).getByLabelText("Queued file notes.txt")).toBeTruthy();
    expect(within(echo).getByLabelText("Queued file a.md")).toBeTruthy();
    for (const label of ["Edit queued message", "Remove queued message", "Steer queued message"]) {
      const button = within(echo).getByRole("button", { name: label }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("title")).toBe("Sending…");
    }
    // One echo alone needs no count header, exactly like one host row.
    expect(screen.queryByRole("button", { name: /queued messages/ })).toBeNull();
  });

  it("counts a pending echo in the header and names sending while it is collapsed", () => {
    dock({
      running: true,
      queue: [ROW],
      pending: [{ id: "submission-1", text: "pending line" }],
    });

    // The collapsed header carries the inline Sending… status, so it is part of the
    // button's own accessible name.
    const header = screen.getByRole("button", { name: /2 queued messages/ });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    // The collapsed header states that at least one row is still on its way.
    expect(header.querySelector("[role='status']")?.textContent).toBe("Sending…");
  });

  it("renders the rows without actions when the caller holds no updateQueue write", () => {
    render(<ChatQueueDock queue={[ROW]} running onError={() => {}} />);

    expect(screen.getByText("first queued line")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit queued message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove queued message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Steer queued message" })).toBeNull();
  });

  describe("a paused queue", () => {
    const PARKED = [
      { id: "p1", text: "first parked line" },
      { id: "p2", text: "second parked line", attachmentCount: 2 },
    ];

    it("names the halt and shows every row without expanding the count header", () => {
      const { container } = dock({
        parked: PARKED,
        onResumeParked: async () => {},
        onEditParked: () => {},
        onDeleteParked: () => {},
      });

      expect(container.querySelector("[data-paused-queue]")).not.toBeNull();
      expect(screen.getByText("Paused")).toBeTruthy();
      expect(screen.getByText("2 messages")).toBeTruthy();
      // A parked row is never counted as queued, and the strip never folds them away.
      expect(screen.queryByRole("button", { name: /queued messages/ })).toBeNull();
      expect(screen.getByText("first parked line")).toBeTruthy();
      expect(screen.getByText("second parked line")).toBeTruthy();
      expect(container.querySelectorAll("[data-parked-row]")).toHaveLength(2);
    });

    it("resumes every parked row from the banner", async () => {
      const onResumeParked = vi.fn(async () => {});
      dock({ parked: PARKED, onResumeParked, onEditParked: () => {}, onDeleteParked: () => {} });

      await act(async () => {
        fireEvent.click(action("Resume paused messages"));
      });

      expect(onResumeParked).toHaveBeenCalledOnce();
    });

    it("deletes one parked row without sending it", () => {
      const onDeleteParked = vi.fn();
      dock({ parked: PARKED, onDeleteParked });

      fireEvent.click(screen.getAllByRole("button", { name: "Delete paused message" })[0] as never);

      expect(onDeleteParked).toHaveBeenCalledWith("p1");
    });

    it("saves an inline edit locally, not through the queue write", async () => {
      const onEditParked = vi.fn();
      const onUpdate = vi.fn(async () => {});
      dock({ parked: PARKED, onUpdate, onEditParked, onDeleteParked: () => {} });

      fireEvent.click(screen.getAllByRole("button", { name: "Edit paused message" })[0] as never);
      // The committing control is named for the kind of row it commits.
      expect(screen.getByRole("button", { name: "Save paused message" })).toBeTruthy();
      const editor = screen.getByRole("textbox", { name: "Edit paused message" });
      fireEvent.input(editor, { target: { value: "first parked line, edited" } });
      fireEvent.keyDown(editor, { key: "Enter" });

      expect(onEditParked).toHaveBeenCalledWith("p1", "first parked line, edited");
      // The abort already withdrew the host row: an edit here is a local write.
      expect(onUpdate).not.toHaveBeenCalled();
    });

    it("says a row carrying attachments resumes text only", () => {
      dock({ parked: PARKED });

      expect(screen.getByText("2 attachments")).toBeTruthy();
      // The sentence is text, not a `title`: a screen reader reads it with the row.
      expect(screen.getByText("Sends text only — its attachments were not kept")).toBeTruthy();
    });

    it("counts the queue beside the paused rows, so neither hides the other", () => {
      const { container } = dock({
        queue: [ROW, SECOND],
        parked: [PARKED[0] as never],
        onResumeParked: async () => {},
        onEditParked: () => {},
        onDeleteParked: () => {},
      });

      expect(screen.getByRole("button", { name: "2 queued messages" })).toBeTruthy();
      expect(container.querySelectorAll("li")).toHaveLength(3);
      expect(screen.getByText("first queued line")).toBeTruthy();
      expect(screen.getByText("first parked line")).toBeTruthy();
    });
  });
});
