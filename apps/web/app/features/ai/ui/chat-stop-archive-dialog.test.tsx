import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { SessionActivity } from "@durable-agents/contracts";

import {
  ChatStopArchiveDialog,
  archiveActivityLine,
  archiveActivityLines,
} from "./chat-stop-archive-dialog.tsx";

const TITLE = "Ship the rail";

const SUBAGENT: SessionActivity = {
  kind: "subagent",
  items: [
    { id: "session-child-1", label: "Worker one" },
    { id: "session-child-2", label: "Worker two" },
  ],
};

/**
 * The activity copy is the reference's own (`locales.ts:203-212`), with the two named
 * families this host reports and no schedule family (no producer).
 */
describe("archiveActivityLine", () => {
  it("names the turn family without per-item identity", () => {
    expect(archiveActivityLine({ kind: "turn" })).toBe("The turn in progress");
  });

  it("counts and names running subagents, singular and plural", () => {
    expect(
      archiveActivityLine({ kind: "subagent", items: [{ id: "a", label: "Worker one" }] }),
    ).toBe("1 running subagent: Worker one");
    expect(archiveActivityLine(SUBAGENT)).toBe("2 running subagents: Worker one, Worker two");
  });

  it("falls back to the item id when the host recorded no label", () => {
    expect(archiveActivityLine({ kind: "subagent", items: [{ id: "session-a" }] })).toBe(
      "1 running subagent: session-a",
    );
  });

  it("counts and names background jobs, singular and plural", () => {
    expect(archiveActivityLine({ kind: "job", items: [{ id: "job-1", label: "build" }] })).toBe(
      "1 background job: build",
    );
    expect(
      archiveActivityLine({
        kind: "job",
        items: [{ id: "job-1", label: "build" }, { id: "job-2" }],
      }),
    ).toBe("2 background jobs: build, job-2");
  });

  it("keeps the host's activity order", () => {
    expect(archiveActivityLines([{ kind: "turn" }, SUBAGENT])).toEqual([
      "The turn in progress",
      "2 running subagents: Worker one, Worker two",
    ]);
  });
});

describe("ChatStopArchiveDialog", () => {
  it("states the reference's title, quoted description and activity list", () => {
    render(
      <ChatStopArchiveDialog
        title={TITLE}
        activity={[{ kind: "turn" }, SUBAGENT]}
        pending={false}
        error={null}
        onOpenChange={() => {}}
        onConfirm={() => {}}
      />,
    );

    expect(screen.getByRole("heading", { name: "Stop and archive this session?" })).toBeTruthy();
    expect(
      screen.getByText(
        `“${TITLE}” still has work in progress. Archiving stops it first; you can restore the session later from the “All conversations (show archived)” filter in the sidebar, and the stopped work will not resume on its own.`,
      ),
    ).toBeTruthy();
    const list = screen.getByRole("list", { name: "Work that will be stopped" });
    expect([...list.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "The turn in progress",
      "2 running subagents: Worker one, Worker two",
    ]);
  });

  it("runs the stop verb from Stop and archive", () => {
    const onConfirm = vi.fn();
    render(
      <ChatStopArchiveDialog
        title={TITLE}
        activity={[{ kind: "turn" }]}
        pending={false}
        error={null}
        onOpenChange={() => {}}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop and archive" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("states the stop in flight as a status and keeps the confirm label", () => {
    render(
      <ChatStopArchiveDialog
        title={TITLE}
        activity={[{ kind: "turn" }]}
        pending
        error={null}
        onOpenChange={() => {}}
        onConfirm={() => {}}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Stopping and archiving…");
    // Upstream keeps "Stop and archive" on the confirm; the pending copy lives in the
    // status line only.
    expect(
      (screen.getByRole("button", { name: "Stop and archive" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("cannot be closed while the stop is in flight", () => {
    const onOpenChange = vi.fn();
    render(
      <ChatStopArchiveDialog
        title={TITLE}
        activity={[{ kind: "turn" }]}
        pending
        error={null}
        onOpenChange={onOpenChange}
        onConfirm={() => {}}
      />,
    );

    // The modal's own close control reports a close, which the pending guard swallows.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Stop and archive this session?" })).toBeTruthy();
  });

  it("states a refused stop in place and stays open", () => {
    render(
      <ChatStopArchiveDialog
        title={TITLE}
        activity={[{ kind: "turn" }]}
        pending={false}
        error="the turn could not be stopped"
        onOpenChange={() => {}}
        onConfirm={() => {}}
      />,
    );

    expect(screen.getByRole("alert").textContent).toBe("the turn could not be stopped");
    expect(screen.getByRole("heading", { name: "Stop and archive this session?" })).toBeTruthy();
  });

  it("cancels without confirming", () => {
    const onOpenChange = vi.fn();
    render(
      <ChatStopArchiveDialog
        title={TITLE}
        activity={[{ kind: "turn" }]}
        pending={false}
        error={null}
        onOpenChange={onOpenChange}
        onConfirm={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
