import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { ProcessActivity } from "@durable-agents/client-transcript";
import { ChatFoldProcess, ChatTurnProcess } from "./chat-turn-process.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-turn-process.module.css"), "utf8");

const settled: ProcessActivity = {
  calls: 2,
  failed: 0,
  counts: [{ category: "read", count: 2 }],
  live: null,
  running: false,
};

const running: ProcessActivity = {
  calls: 1,
  failed: 0,
  counts: [{ category: "commands", count: 1 }],
  live: { category: "commands", detail: "pnpm test" },
  running: true,
};

describe("ChatTurnProcess", () => {
  it("marks the section with the turn", () => {
    const { container } = render(
      <ChatTurnProcess turn={3} activity={settled} label="Completed">
        <p>member</p>
      </ChatTurnProcess>,
    );

    expect(container.querySelector("[data-chat-turn-process='3']")).toBeTruthy();
  });

  it("titles a settled range with the outcome and a running one with its live verb", () => {
    const settledView = render(
      <ChatTurnProcess turn={1} activity={settled} label="Completed in 1s" summary="Reads">
        <p>member</p>
      </ChatTurnProcess>,
    );
    expect(settledView.getByText("Completed in 1s")).toBeTruthy();
    expect(settledView.getByText("Reads")).toBeTruthy();
    expect(settledView.queryByText("Process")).toBeNull();
    // The whole-Turn control is a settled row: the running treatment belongs to a group.
    expect(settledView.container.querySelector("[data-shimmer]")).toBeNull();

    render(
      <ChatTurnProcess turn={2} activity={running} label="Running pnpm test">
        <p>member</p>
      </ChatTurnProcess>,
    );
    expect(screen.getByText("Running pnpm test")).toBeTruthy();
  });

  it("keeps a folded range's body in the DOM for browser find", () => {
    const { container } = render(
      <ChatTurnProcess turn={1} activity={settled} label="Completed">
        <p>member</p>
      </ChatTurnProcess>,
    );
    const trigger = container.querySelector("[data-disclosure-row]");

    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector('[hidden="until-found"]')).toBeTruthy();
    expect(sheet).toMatch(/\.body\[hidden="until-found"\]\s*\{[^}]*padding:\s*0/);
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("dashboard-chat");
  });

  it("keeps a reply-preserving fold's body in flow and hides only its process runs", () => {
    const { container } = render(
      <ChatTurnProcess turn={1} activity={settled} label="Completed" keepRepliesVisible>
        <ChatFoldProcess>
          <p>process row</p>
        </ChatFoldProcess>
        <p>first answer</p>
      </ChatTurnProcess>,
    );
    const body = container.querySelector("[data-body-indent]");
    const run = container.querySelector("[data-chat-fold-process]");
    const trigger = container.querySelector("[data-disclosure-row]");

    // The fold is closed, but its body is not hidden: the reply beside the run keeps
    // its seat while the run hides under a searchable zero-height box.
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(body?.getAttribute("hidden")).toBeNull();
    expect(run?.getAttribute("hidden")).toBe("until-found");
    expect(screen.getByText("first answer").closest("[hidden]")).toBeNull();

    // Browser find opens the fold instead of leaving the reader on a hidden row.
    fireEvent(run!, new Event("beforematch"));

    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("[data-chat-fold-process]")?.getAttribute("hidden")).toBeNull();
  });

  it("reports a fold the reader closed", () => {
    const closed: boolean[] = [];
    render(
      <ChatTurnProcess
        turn={1}
        activity={settled}
        label="Completed"
        onFoldClose={() => closed.push(true)}
      >
        <p>member</p>
      </ChatTurnProcess>,
    );

    fireEvent.click(screen.getByRole("button"));
    expect(closed).toEqual([]);
    fireEvent.click(screen.getByRole("button"));

    expect(closed).toEqual([true]);
  });
});
