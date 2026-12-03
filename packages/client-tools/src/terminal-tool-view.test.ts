import { describe, expect, it } from "vite-plus/test";
import type { ToolRowState } from "@durable-agents/contracts";

import {
  isTerminalTool,
  isTerminalCardView,
  TERMINAL_BLOCK_COPY,
  TERMINAL_FIELD_LABELS,
  TERMINAL_FOLD_COPY,
  TERMINAL_OUTPUT_TRUNCATED,
  TERMINAL_RECEIPTS,
  TERMINAL_RUNNING,
  TERMINAL_STATUS_EXITED,
  TERMINAL_TOOL_NAMES,
  TERMINAL_TOOL_TITLES,
  TERMINAL_WAIT_REASONS,
  terminalBackgroundBody,
  terminalBackgroundReceipt,
  terminalBackgroundTitle,
  terminalCountCopy,
  terminalExitCodeOf,
  terminalExitLabel,
  terminalExitOf,
  terminalLinesCopy,
  terminalListReceipts,
  terminalOpenReceipt,
  terminalPendingReceipt,
  terminalReadReceipt,
  terminalReceipt,
  terminalRowSummary,
  terminalRunState,
  terminalSessionBadge,
  terminalSignalReceipt,
  terminalCloseReceipt,
  terminalToolView,
  terminalWaitCopy,
} from "./terminal-tool-view.js";

/**
 * The terminal card models' pure decode contract. The committed shapes are the host tools'
 * result values (the fixed shapes the wave-3 client was built against); every reader is
 * all-or-nothing, so a payload the host did not commit yields `null` and the row keeps its raw
 * In/Out text. No fact here is repaired, guessed, or read from the model-facing text.
 */

const RUNNING = { kind: "running" as const };
const EXITED = { kind: "exited" as const, exitCode: 0, signal: null };
const FAILED = { kind: "exited" as const, exitCode: 7, signal: null };
const KILLED = { kind: "exited" as const, exitCode: null, signal: "SIGTERM" };

function view(name: string, details: unknown, input: unknown = {}, rowState: ToolRowState = "ok") {
  return terminalToolView({ name, details, input, rowState });
}

describe("the terminal tool names", () => {
  it("recognises the six names upstream installs, and nothing else", () => {
    expect([...TERMINAL_TOOL_NAMES]).toEqual([
      "terminal_open",
      "terminal_send",
      "terminal_read",
      "terminal_signal",
      "terminal_close",
      "terminal_list",
    ]);
    for (const name of TERMINAL_TOOL_NAMES) expect(isTerminalTool(name)).toBe(true);
    for (const name of ["bash", "read", "terminal", "terminal_forget", ""])
      expect(isTerminalTool(name)).toBe(false);
  });

  it("titles each row with upstream's own copy", () => {
    expect(TERMINAL_TOOL_TITLES).toEqual({
      terminal_open: "Open terminal",
      terminal_send: "Terminal",
      terminal_read: "Read terminal",
      terminal_list: "List terminals",
      terminal_signal: "Signal terminal",
      terminal_close: "Close terminal",
    });
  });

  it("summarises the collapsed row from the recorded arguments", () => {
    expect(terminalRowSummary("terminal_open", { type: "shell" })).toBe("shell");
    expect(terminalRowSummary("terminal_open", { name: "build" })).toBe("build");
    expect(terminalRowSummary("terminal_send", '{"sessionId":"t1","text":"ls"}')).toBe("t1");
    expect(terminalRowSummary("terminal_read", { sessionId: "t1" })).toBe("t1");
    expect(terminalRowSummary("terminal_signal", { sessionId: "t1", signal: "SIGINT" })).toBe("t1");
    expect(terminalRowSummary("terminal_close", { sessionId: "t1" })).toBe("t1");
    expect(terminalRowSummary("terminal_list", "{}")).toBeNull();
    expect(terminalRowSummary("terminal_read", "not json")).toBeNull();
  });
});

describe("terminal_open", () => {
  const details = {
    sessionId: "t1",
    name: "build",
    type: "shell",
    pid: 4242,
    status: RUNNING,
    motd: "da> ",
  };

  it("decodes the started session and its startup output", () => {
    expect(view("terminal_open", details)).toEqual({ kind: "open", ...details });
  });

  it("keeps the name and pid optional and an empty motd a real value", () => {
    expect(
      view("terminal_open", { sessionId: "t1", type: "shell", status: RUNNING, motd: "" }),
    ).toEqual({ kind: "open", sessionId: "t1", type: "shell", status: RUNNING, motd: "" });
  });

  it("refuses a payload missing or mistyping a committed field", () => {
    expect(view("terminal_open", undefined)).toBeNull();
    expect(view("terminal_open", "started")).toBeNull();
    expect(view("terminal_open", { ...details, motd: undefined })).toBeNull();
    expect(view("terminal_open", { ...details, type: "" })).toBeNull();
    expect(view("terminal_open", { ...details, sessionId: 7 })).toBeNull();
    expect(view("terminal_open", { ...details, status: { kind: "zombie" } })).toBeNull();
    expect(view("terminal_open", { ...details, pid: "42" })).toBeNull();
    expect(view("terminal_open", { ...details, name: "" })).toBeNull();
  });
});

describe("terminal_send (both send arms)", () => {
  const details = {
    kind: "foreground",
    viewport: "file.txt",
    waitReason: "stdin_read",
    sessionStatus: RUNNING,
    truncated: false,
  };
  const input = { sessionId: "t1", text: "ls\n" };

  it("decodes the foreground result beside the call's own target and text", () => {
    expect(view("terminal_send", details, input)).toEqual({
      kind: "send",
      sessionId: "t1",
      text: "ls\n",
      viewport: "file.txt",
      waitReason: "stdin_read",
      sessionStatus: RUNNING,
      truncated: false,
    });
  });

  it("keeps an empty text (Enter alone) and an empty viewport", () => {
    const empty = view(
      "terminal_send",
      { ...details, viewport: "" },
      { sessionId: "t1", text: "" },
    );
    expect(empty).toMatchObject({ kind: "send", text: "", viewport: "" });
  });

  it("decodes the background arm as the target session and the started job", () => {
    expect(view("terminal_send", { kind: "background", jobId: "job-7" }, input)).toEqual({
      kind: "background",
      sessionId: "t1",
      jobId: "job-7",
    });
  });

  it("refuses a background payload without a readable job id or target session", () => {
    expect(view("terminal_send", { kind: "background", jobId: "" }, input)).toBeNull();
    expect(view("terminal_send", { kind: "background" }, input)).toBeNull();
    expect(
      view("terminal_send", { kind: "background", jobId: "job-7" }, { text: "ls" }),
    ).toBeNull();
    expect(view("terminal_send", { kind: "other", jobId: "job-7" }, input)).toBeNull();
    expect(view("terminal_send", { ...details, kind: undefined }, input)).toBeNull();
  });

  it("refuses a wait reason outside upstream's closed union", () => {
    for (const waitReason of TERMINAL_WAIT_REASONS)
      expect(view("terminal_send", { ...details, waitReason }, input), waitReason).not.toBeNull();
    expect(view("terminal_send", { ...details, waitReason: "waiting" }, input)).toBeNull();
    expect(view("terminal_send", { ...details, waitReason: undefined }, input)).toBeNull();
  });

  it("refuses an unreadable status or truncation flag", () => {
    expect(
      view("terminal_send", { ...details, sessionStatus: { kind: "exited" } }, input),
    ).toBeNull();
    expect(view("terminal_send", { ...details, truncated: "false" }, input)).toBeNull();
    expect(view("terminal_send", { ...details, viewport: undefined }, input)).toBeNull();
  });

  it("refuses a call whose arguments cannot name its target or text", () => {
    expect(view("terminal_send", details, { text: "ls" })).toBeNull();
    expect(view("terminal_send", details, { sessionId: "", text: "ls" })).toBeNull();
    expect(view("terminal_send", details, { sessionId: "t1" })).toBeNull();
    expect(view("terminal_send", details, "not json")).toBeNull();
  });
});

describe("terminal_read", () => {
  const details = {
    text: "line 1\nline 2",
    totalLines: 40,
    lineBegin: 1,
    lineEnd: 20,
    truncated: true,
  };

  it("decodes the page and its bounds beside the call's target session", () => {
    expect(view("terminal_read", details, { sessionId: "t1" })).toEqual({
      kind: "read",
      sessionId: "t1",
      ...details,
    });
  });

  it("accepts an empty page and a zero-total file", () => {
    expect(
      view(
        "terminal_read",
        { text: "", totalLines: 0, lineBegin: 0, lineEnd: 0, truncated: false },
        { sessionId: "t1" },
      ),
    ).toMatchObject({ kind: "read", text: "", totalLines: 0 });
  });

  it("refuses a page whose numbers are not the host's line counts", () => {
    expect(view("terminal_read", { ...details, totalLines: -1 }, { sessionId: "t1" })).toBeNull();
    expect(view("terminal_read", { ...details, lineBegin: 1.5 }, { sessionId: "t1" })).toBeNull();
    expect(
      view("terminal_read", { ...details, lineBegin: 20, lineEnd: 1 }, { sessionId: "t1" }),
    ).toBeNull();
    expect(
      view("terminal_read", { ...details, truncated: undefined }, { sessionId: "t1" }),
    ).toBeNull();
    expect(view("terminal_read", details, {})).toBeNull();
  });
});

describe("terminal_list", () => {
  const sessions = [
    { sessionId: "t1", name: "build", type: "shell", pid: 4242, status: RUNNING },
    { sessionId: "t2", type: "shell", status: EXITED },
  ];

  it("decodes the committed owner-scoped array", () => {
    expect(view("terminal_list", sessions)).toEqual({ kind: "list", sessions });
  });

  it("keeps an empty list a real answer", () => {
    expect(view("terminal_list", [])).toEqual({ kind: "list", sessions: [] });
  });

  it("refuses a non-array root and any malformed row", () => {
    expect(view("terminal_list", { sessions })).toBeNull();
    expect(view("terminal_list", "[]")).toBeNull();
    expect(view("terminal_list", [sessions[0], { sessionId: "t2" }])).toBeNull();
    expect(view("terminal_list", [{ ...sessions[0], type: 7 }])).toBeNull();
  });
});

describe("terminal_signal", () => {
  it("decodes the delivered receipt and the call's signal and target", () => {
    expect(
      view(
        "terminal_signal",
        { delivered: true, targetPgid: 518 },
        { sessionId: "t1", signal: "SIGINT" },
      ),
    ).toEqual({ kind: "signal", sessionId: "t1", signal: "SIGINT", targetPgid: 518 });
  });

  it("refuses an undelivered or malformed receipt", () => {
    expect(
      view(
        "terminal_signal",
        { delivered: false, targetPgid: 518 },
        { sessionId: "t1", signal: "SIGINT" },
      ),
    ).toBeNull();
    expect(
      view(
        "terminal_signal",
        { delivered: true, targetPgid: 0 },
        { sessionId: "t1", signal: "SIGINT" },
      ),
    ).toBeNull();
    expect(
      view("terminal_signal", { delivered: true, targetPgid: 518 }, { sessionId: "t1" }),
    ).toBeNull();
    expect(
      view(
        "terminal_signal",
        { delivered: true, targetPgid: 518 },
        { sessionId: "t1", signal: "" },
      ),
    ).toBeNull();
  });
});

describe("terminal_close", () => {
  it("decodes both idempotent outcomes from the result's own session", () => {
    expect(view("terminal_close", { sessionId: "t1", outcome: "closed" })).toEqual({
      kind: "close",
      sessionId: "t1",
      outcome: "closed",
    });
    expect(view("terminal_close", { sessionId: "t1", outcome: "already-closing" })).toEqual({
      kind: "close",
      sessionId: "t1",
      outcome: "already-closing",
    });
  });

  it("refuses an unknown outcome or a missing session", () => {
    expect(view("terminal_close", { sessionId: "t1", outcome: "killed" })).toBeNull();
    expect(view("terminal_close", { outcome: "closed" })).toBeNull();
    expect(view("terminal_close", { sessionId: "t1" })).toBeNull();
  });
});

describe("the pending and failure arms", () => {
  it("draws a running model from the arguments while the call has no result", () => {
    expect(view("terminal_send", undefined, { sessionId: "t1", text: "ls" }, "preparing")).toEqual({
      kind: "pending",
      tool: "terminal_send",
      sessionId: "t1",
      text: "ls",
      type: null,
      name: null,
      signal: null,
    });
    expect(view("terminal_open", undefined, { type: "shell", name: "build" }, "running")).toEqual({
      kind: "pending",
      tool: "terminal_open",
      sessionId: null,
      text: null,
      type: "shell",
      name: "build",
      signal: null,
    });
  });

  it("never draws a pending card for a call the run ended without answering", () => {
    expect(view("terminal_open", undefined, {}, "stopped")).toBeNull();
    expect(view("terminal_open", undefined, {}, "ok")).toBeNull();
  });

  it("answers a failed call with the no-card failure view", () => {
    const failure = view("terminal_read", { code: "NO_SESSION", error: "no session" }, {}, "error");
    expect(failure).toEqual({ kind: "failure", tool: "terminal_read" });
    expect(failure === null ? null : isTerminalCardView(failure)).toBe(false);
  });

  it("refuses a settled call whose details do not decode", () => {
    expect(view("terminal_open", { nope: true }, {})).toBeNull();
    expect(view("terminal_list", null, {})).toBeNull();
  });

  it("returns null for a name that is not one of the six", () => {
    expect(view("bash", { sessionId: "t1" }, {})).toBeNull();
  });
});

describe("the ported copy", () => {
  it("labels a running, failed and clean session as upstream does", () => {
    expect(terminalRunState(RUNNING)).toEqual({ state: "ongoing", label: "Running" });
    expect(terminalRunState(FAILED)).toEqual({ state: "error", label: "Failed" });
    expect(terminalRunState(KILLED)).toEqual({ state: "error", label: "Failed" });
    expect(terminalRunState(EXITED)).toEqual({ state: "done", label: "Done" });
    expect(TERMINAL_BLOCK_COPY.noOutput).toBe("No output");
    expect(TERMINAL_BLOCK_COPY.sendInput).toBe("(send input)");
    expect(TERMINAL_BLOCK_COPY.session("t1")).toBe("Terminal t1");
    expect(terminalWaitCopy("timeout")).toBe("wait: timeout");
    expect(terminalBackgroundTitle("t1")).toBe("Send to terminal t1 in background");
    expect(terminalBackgroundBody("job-7")).toBe("started background job job-7");
  });

  it("states a failing settle without inventing an exit code", () => {
    expect(terminalExitLabel(RUNNING)).toBeNull();
    expect(terminalExitLabel(EXITED)).toBeNull();
    expect(terminalExitLabel(FAILED)).toBe("exit code 7");
    expect(terminalExitLabel(KILLED)).toBe("signal SIGTERM");
    expect(terminalExitLabel({ kind: "exited", exitCode: null, signal: null })).toBe(
      "no exit code",
    );
  });

  it("badges a list row Running or Exited, success only for a zero code", () => {
    expect(terminalSessionBadge(RUNNING)).toEqual({ label: "Running", tone: "business" });
    expect(terminalSessionBadge(EXITED)).toEqual({
      label: TERMINAL_STATUS_EXITED,
      tone: "success",
    });
    expect(terminalSessionBadge(FAILED)).toEqual({
      label: TERMINAL_STATUS_EXITED,
      tone: "neutral",
    });
  });

  it("keeps upstream's receipt, field and fold strings verbatim", () => {
    expect(TERMINAL_RECEIPTS).toEqual({
      started: "Started",
      signal: "Signal delivered",
      closed: "Closed",
      closing: "Closing",
    });
    expect(TERMINAL_FOLD_COPY.expand(9)).toBe("… 9 more lines");
    expect(TERMINAL_FOLD_COPY.expandAria(9)).toBe("Expand the remaining 9 output lines");
    expect(TERMINAL_FOLD_COPY.collapse).toBe("Collapse");
    expect(TERMINAL_FOLD_COPY.collapseAria).toBe("Collapse output");
    expect(TERMINAL_OUTPUT_TRUNCATED).toBe("Output truncated");
    expect(terminalLinesCopy(1, 20, 40)).toBe("Lines 1–20 of 40");
    expect(terminalCountCopy(2)).toBe("2 terminals");
    expect(TERMINAL_RUNNING).toBe("Running…");
    expect(TERMINAL_FIELD_LABELS).toEqual({
      type: "Type",
      pid: "Process ID",
      exitCode: "Exit code",
      signal: "Signal",
      processGroup: "Process group",
    });
  });
});

describe("the receipt models", () => {
  it("titles an open receipt with the name, or the session id, and badges Started", () => {
    const open = terminalOpenReceipt({
      kind: "open",
      sessionId: "t1",
      name: "build",
      type: "shell",
      status: RUNNING,
      motd: "da> ",
    });
    expect(open.card.title).toBe("build");
    expect(open.card.subtitle).toBe("t1");
    expect(open.card.badge).toEqual({ label: "Started", tone: "business" });
    expect(open.card.fields).toEqual([{ label: "Type", value: "shell" }]);
    expect(open.code).toBe("da> ");

    const unnamed = terminalOpenReceipt({
      kind: "open",
      sessionId: "t1",
      type: "shell",
      status: RUNNING,
      motd: "",
    });
    expect(unnamed.card.title).toBe("t1");
    expect(unnamed.card.subtitle).toBeUndefined();
    // No startup output is not a fabricated placeholder: the receipt has no code block.
    expect(unnamed.code).toBeNull();
  });

  it("states a read receipt's bounds, truncation and page", () => {
    const read = terminalReadReceipt({
      kind: "read",
      sessionId: "t1",
      text: "line 1",
      totalLines: 40,
      lineBegin: 1,
      lineEnd: 20,
      truncated: true,
    });
    expect(read.card.title).toBe("t1");
    expect(read.card.subtitle).toBe("Lines 1–20 of 40");
    expect(read.card.note).toBe("Output truncated");
    expect(read.card.fields).toEqual([]);
    expect(read.code).toBe("line 1");
  });

  it("renders one list row per session with type, pid and status", () => {
    const list = terminalListReceipts({
      kind: "list",
      sessions: [
        { sessionId: "t1", name: "build", type: "shell", pid: 4242, status: RUNNING },
        { sessionId: "t2", type: "zsh", status: KILLED },
      ],
    });
    expect(list.caption).toBe("2 terminals");
    expect(list.rows[0]).toEqual({
      title: "build",
      subtitle: "t1",
      badge: { label: "Running", tone: "business" },
      fields: [
        { label: "Type", value: "shell" },
        { label: "Process ID", value: "4242" },
      ],
    });
    expect(list.rows[1]).toEqual({
      title: "t2",
      badge: { label: "Exited", tone: "neutral" },
      fields: [
        { label: "Type", value: "zsh" },
        { label: "Exit code", value: "null" },
        { label: "Signal", value: "SIGTERM" },
      ],
    });
  });

  it("states the signal receipt's signal and process group", () => {
    const signal = terminalSignalReceipt({
      kind: "signal",
      sessionId: "t1",
      signal: "SIGINT",
      targetPgid: 518,
    });
    expect(signal.card.title).toBe("t1");
    expect(signal.card.badge).toEqual({ label: "Signal delivered", tone: "success" });
    expect(signal.card.fields).toEqual([
      { label: "Signal", value: "SIGINT" },
      { label: "Process group", value: "518" },
    ]);
  });

  it("badges close Closed or Closing from the recorded outcome", () => {
    expect(
      terminalCloseReceipt({ kind: "close", sessionId: "t1", outcome: "closed" }).card.badge,
    ).toEqual({ label: "Closed", tone: "neutral" });
    expect(
      terminalCloseReceipt({ kind: "close", sessionId: "t1", outcome: "already-closing" }).card
        .badge,
    ).toEqual({ label: "Closing", tone: "neutral" });
  });

  it("draws the background receipt as upstream's title and result sentence", () => {
    const receipt = terminalBackgroundReceipt({
      kind: "background",
      sessionId: "t1",
      jobId: "job-7",
    });
    expect(receipt.card.title).toBe("Send to terminal t1 in background");
    expect(receipt.card.fields).toEqual([]);
    expect(receipt.card.lines).toEqual(["started background job job-7"]);
    expect(receipt.card.badge).toBeUndefined();
    expect(receipt.code).toBeNull();
    // The one receipt dispatcher routes the background arm to the same receipt.
    expect(terminalReceipt({ kind: "background", sessionId: "t1", jobId: "job-7" })).toEqual(
      receipt,
    );
  });

  it("draws a pending receipt without claiming a result", () => {
    const pending = terminalPendingReceipt({
      kind: "pending",
      tool: "terminal_read",
      sessionId: "t1",
      text: null,
      type: null,
      name: null,
      signal: null,
    });
    expect(pending.card.title).toBe("t1");
    expect(pending.card.badge).toBeUndefined();
    expect(pending.card.note).toBe(TERMINAL_RUNNING);
    expect(pending.code).toBeNull();
  });
});

describe("terminalExitOf", () => {
  it("carries the recorded signal beside the code", () => {
    expect(
      terminalExitOf("terminal_send", {
        sessionStatus: { kind: "exited", exitCode: null, signal: "SIGTERM" },
      }),
    ).toEqual({ exitCode: null, signal: "SIGTERM" });
    expect(
      terminalExitOf("terminal_open", {
        status: { kind: "exited", exitCode: 3, signal: null },
      }),
    ).toEqual({ exitCode: 3, signal: null });
  });

  it("is null for a running session, a multi-session list, or a call with no snapshot", () => {
    expect(terminalExitOf("terminal_send", { sessionStatus: { kind: "running" } })).toBeNull();
    expect(
      terminalExitOf("terminal_list", [{ status: { kind: "exited", exitCode: 2, signal: null } }]),
    ).toBeNull();
    expect(terminalExitOf("terminal_read", { text: "page" })).toBeNull();
    expect(terminalExitOf("bash", { exitCode: 2 })).toBeNull();
  });
});

describe("terminalExitCodeOf", () => {
  it("reads a settled send's sessionStatus and an open's status", () => {
    expect(
      terminalExitCodeOf("terminal_send", {
        sessionStatus: { kind: "exited", exitCode: 2, signal: null },
      }),
    ).toBe(2);
    expect(
      terminalExitCodeOf("terminal_open", {
        status: { kind: "exited", exitCode: 3, signal: null },
      }),
    ).toBe(3);
  });

  it("is null for running, a null code, a multi-session list, or a failed tool payload", () => {
    expect(terminalExitCodeOf("terminal_send", { sessionStatus: { kind: "running" } })).toBeNull();
    expect(
      terminalExitCodeOf("terminal_send", {
        sessionStatus: { kind: "exited", exitCode: null, signal: "SIGTERM" },
      }),
    ).toBeNull();
    expect(
      terminalExitCodeOf("terminal_list", [
        { status: { kind: "exited", exitCode: 2, signal: null } },
      ]),
    ).toBeNull();
    expect(terminalExitCodeOf("terminal_read", { text: "page" })).toBeNull();
    expect(
      terminalExitCodeOf("terminal_send", { code: "NO_BACKEND", error: "refused" }),
    ).toBeNull();
    expect(terminalExitCodeOf("bash", { exitCode: 2 })).toBeNull();
  });
});
