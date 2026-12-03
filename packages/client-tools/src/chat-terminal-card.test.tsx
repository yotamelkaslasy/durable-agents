import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { ToolRowState } from "@durable-agents/contracts";

import { ChatTerminalCard } from "./chat-terminal-card.js";
import {
  isTerminalCardView,
  TERMINAL_OUTPUT_TRUNCATED,
  terminalToolView,
  type TerminalCardView,
} from "./terminal-tool-view.js";

/**
 * The committed `terminal_*` cards' render contract. The facts are the ones the host commits
 * (`details` plus the call's arguments); the assertions read only those — a card never invents
 * an exit code, a session, or an output line. The copy is upstream's English (see
 * `terminal-tool-view.ts` for the ported keys).
 */

function decode(
  name: string,
  details: unknown,
  input: unknown = {},
  rowState: ToolRowState = "ok",
): TerminalCardView {
  const model = terminalToolView({ name, details, input, rowState });
  if (model === null || !isTerminalCardView(model))
    throw new Error(`expected a terminal card view for ${name}`);
  return model;
}

function renderCard(
  name: string,
  details: unknown,
  input: unknown = {},
  rowState: ToolRowState = "ok",
) {
  return render(<ChatTerminalCard model={decode(name, details, input, rowState)} />);
}

const RUNNING = { kind: "running" as const };
const EXITED = { kind: "exited" as const, exitCode: 0, signal: null };

function sendDetails(overrides: Record<string, unknown> = {}) {
  return {
    kind: "foreground",
    viewport: "done\n",
    waitReason: "inferred_idle",
    sessionStatus: RUNNING,
    truncated: false,
    ...overrides,
  };
}

describe("the terminal_send card", () => {
  it("draws the typed text, the viewport, the session line and the wait reason", () => {
    const { container } = renderCard("terminal_send", sendDetails(), {
      sessionId: "t1",
      text: "ls\n",
    });

    const card = container.querySelector("[data-tool-terminal='send']");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("ls");
    expect(card?.textContent).toContain("done");
    expect(card?.textContent).toContain("Terminal t1");
    expect(card?.textContent).toContain("wait: inferred_idle");
    // The session is running, so the block's run state is the ongoing label.
    expect(card?.textContent).toContain("Running");
  });

  it("resolves the run state and pill from the session's own status", () => {
    const clean = renderCard("terminal_send", sendDetails({ sessionStatus: EXITED }), {
      sessionId: "t1",
      text: "exit",
    });
    expect(clean.container.textContent).toContain("Done");
    // A clean settle states no exit code: there is no failure to name.
    expect(clean.container.textContent).not.toContain("exit code");
    clean.unmount();

    const failed = renderCard(
      "terminal_send",
      sendDetails({ sessionStatus: { kind: "exited", exitCode: 7, signal: null } }),
      { sessionId: "t1", text: "exit" },
    );
    expect(failed.container.textContent).toContain("Failed");
    expect(failed.container.textContent).toContain("exit code 7");
    failed.unmount();

    const signal = renderCard(
      "terminal_send",
      sendDetails({ sessionStatus: { kind: "exited", exitCode: null, signal: "SIGTERM" } }),
      { sessionId: "t1", text: "exit" },
    );
    expect(signal.container.textContent).toContain("signal SIGTERM");
    signal.unmount();

    const noCode = renderCard(
      "terminal_send",
      sendDetails({ sessionStatus: { kind: "exited", exitCode: null, signal: null } }),
      { sessionId: "t1", text: "exit" },
    );
    expect(noCode.container.textContent).toContain("no exit code");
  });

  it("states Enter alone and an empty viewport in upstream's own words", () => {
    const { container } = renderCard("terminal_send", sendDetails({ viewport: "" }), {
      sessionId: "t1",
      text: "",
    });
    expect(container.textContent).toContain("(send input)");
    expect(container.textContent).toContain("No output");
  });

  it("marks a short body the host truncated without a fold control", () => {
    const { container } = renderCard(
      "terminal_send",
      sendDetails({ viewport: "short", truncated: true }),
      { sessionId: "t1", text: "run" },
    );

    expect(screen.getByText(TERMINAL_OUTPUT_TRUNCATED)).toBeTruthy();
    // Nothing was dropped from the block itself, so there is no fold button.
    expect(container.querySelector("[data-marker='fold']")).toBeNull();
  });

  it("folds a long viewport with upstream's expand copy and states the upstream truncation", () => {
    const viewport = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join("\n");
    const { container } = renderCard("terminal_send", sendDetails({ viewport, truncated: true }), {
      sessionId: "t1",
      text: "run",
    });

    const fold = container.querySelector("[data-marker='fold']");
    expect(fold?.getAttribute("aria-label")).toBe("Expand the remaining 4 output lines");
    expect(fold?.textContent).toContain("… 4 more lines");
    // The upstream cut is stated beside the fold, not implied by it.
    expect(container.textContent).toContain(TERMINAL_OUTPUT_TRUNCATED);

    fireEvent.click(fold as Element);
    expect(container.querySelector("[data-marker='fold']")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(container.textContent).toContain("line 20");
  });
});

describe("the terminal_send background receipt", () => {
  it("renders upstream's title and started-job body from the committed background arm", () => {
    const { container } = renderCard(
      "terminal_send",
      { kind: "background", jobId: "job-7" },
      { sessionId: "t1", text: "tail -f log" },
    );
    const card = container.querySelector("[data-tool-terminal='background']");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Send to terminal t1 in background");
    expect(card?.textContent).toContain("started background job job-7");
    // The foreground block is not drawn for the background arm.
    expect(container.querySelector("[data-tool-terminal='send']")).toBeNull();
  });
});

describe("the terminal_open receipt", () => {
  it("states the started session, its type and its startup output", () => {
    const { container } = renderCard("terminal_open", {
      sessionId: "t1",
      name: "build",
      type: "shell",
      pid: 4242,
      status: RUNNING,
      motd: "da> ",
    });
    const card = container.querySelector("[data-tool-terminal='open']");
    expect(card?.textContent).toContain("build");
    expect(card?.textContent).toContain("t1");
    expect(card?.textContent).toContain("Started");
    expect(card?.textContent).toContain("Type");
    expect(card?.textContent).toContain("shell");
    expect(container.querySelector("[data-tool-terminal-code]")?.textContent).toBe("da> ");
  });

  it("draws no code block when the shell printed no startup output", () => {
    const { container } = renderCard("terminal_open", {
      sessionId: "t1",
      type: "shell",
      status: RUNNING,
      motd: "",
    });
    expect(container.querySelector("[data-tool-terminal-code]")).toBeNull();
  });
});

describe("the terminal_read receipt", () => {
  it("states the page bounds, the truncation and the page itself", () => {
    const { container } = renderCard(
      "terminal_read",
      {
        text: "line one\nline two",
        totalLines: 40,
        lineBegin: 1,
        lineEnd: 20,
        truncated: true,
      },
      { sessionId: "t1" },
    );
    const card = container.querySelector("[data-tool-terminal='read']");
    expect(card?.textContent).toContain("t1");
    expect(card?.textContent).toContain("Lines 1–20 of 40");
    expect(card?.textContent).toContain(TERMINAL_OUTPUT_TRUNCATED);
    expect(container.querySelector("[data-tool-terminal-code]")?.textContent).toBe(
      "line one\nline two",
    );
  });

  it("normalizes the recorded terminal escapes before drawing the page", () => {
    const { container } = renderCard(
      "terminal_read",
      {
        text: "\r\u001b[Kframe-1\r\u001b[Kframe-2",
        totalLines: 1,
        lineBegin: 1,
        lineEnd: 1,
        truncated: false,
      },
      { sessionId: "t1" },
    );
    expect(container.querySelector("[data-tool-terminal-code]")?.textContent).toBe("frame-2");
    expect(container.textContent).not.toContain("\u001b");
  });
});

describe("the terminal_list card", () => {
  it("draws upstream's count caption and one row per recorded session", () => {
    const { container } = renderCard("terminal_list", [
      { sessionId: "t1", name: "build", type: "shell", pid: 4242, status: RUNNING },
      { sessionId: "t2", type: "zsh", status: { kind: "exited", exitCode: 0, signal: null } },
    ]);

    expect(container.querySelector("[data-tool-terminal='list']")).not.toBeNull();
    expect(container.querySelector("[data-tool-terminal-count]")?.textContent).toBe("2 terminals");
    expect(screen.getAllByText("Type")).toHaveLength(2);
    expect(container.textContent).toContain("build");
    expect(container.textContent).toContain("t1");
    expect(container.textContent).toContain("4242");
    expect(container.textContent).toContain("Exited");
    expect(container.textContent).toContain("zsh");
  });

  it("states an empty owner-scoped list instead of drawing nothing", () => {
    const { container } = renderCard("terminal_list", []);
    expect(container.querySelector("[data-tool-terminal-count]")?.textContent).toBe("0 terminals");
    expect(screen.getByText("No results")).toBeTruthy();
  });
});

describe("the terminal_signal and terminal_close receipts", () => {
  it("states the delivered signal and the process group it reached", () => {
    const { container } = renderCard(
      "terminal_signal",
      { delivered: true, targetPgid: 518 },
      { sessionId: "t1", signal: "SIGINT" },
    );
    const card = container.querySelector("[data-tool-terminal='signal']");
    expect(card?.textContent).toContain("t1");
    expect(card?.textContent).toContain("Signal delivered");
    expect(card?.textContent).toContain("SIGINT");
    expect(card?.textContent).toContain("Process group");
    expect(card?.textContent).toContain("518");
  });

  it("distinguishes a closed session from one already closing", () => {
    const closed = renderCard("terminal_close", { sessionId: "t1", outcome: "closed" });
    expect(closed.container.textContent).toContain("Closed");
    closed.unmount();

    const closing = renderCard("terminal_close", {
      sessionId: "t1",
      outcome: "already-closing",
    });
    expect(closing.container.textContent).toContain("Closing");
  });
});

describe("the running card", () => {
  it("draws the send's command while the call has no result", () => {
    const { container } = renderCard(
      "terminal_send",
      undefined,
      { sessionId: "t1", text: "make test" },
      "running",
    );
    const card = container.querySelector("[data-tool-terminal='pending']");
    expect(card?.textContent).toContain("make test");
    expect(card?.textContent).toContain("Terminal t1");
    // Banner only: a running send with nothing printed draws no output region.
    expect(container.querySelector("[role='log']")).toBeNull();
  });

  it("states a still-arriving control call as running, with no receipt claimed", () => {
    const { container } = renderCard("terminal_read", undefined, { sessionId: "t1" }, "preparing");
    const card = container.querySelector("[data-tool-terminal='pending']");
    expect(card?.textContent).toContain("t1");
    expect(card?.textContent).toContain("Running…");
    expect(card?.textContent).not.toContain("Start");
  });
});
