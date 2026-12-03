import type { RequestView } from "@durable-agents/contracts";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatTrajectoryLedger } from "./chat-trajectory-ledger.tsx";
import { trajectoryFolds, trajectoryRecords } from "@durable-agents/client-transcript";
import type { TrajectoryRecord } from "@durable-agents/client-transcript";

const record = (recordId: string, overrides: Partial<TrajectoryRecord> = {}): TrajectoryRecord => ({
  recordId,
  entryId: "",
  index: 1,
  kind: "compacted",
  itemKind: "compacted",
  turn: 1,
  step: 0,
  group: "step",
  preview: "",
  inputDetail: null,
  outputDetail: null,
  thinkingDetail: null,
  facts: { ranMs: null, steps: null, inputTokens: null, outputTokens: null },
  ...overrides,
});

const userRecord = (recordId: string, turn: number): TrajectoryRecord =>
  record(recordId, { kind: "user", itemKind: "user", turn, group: "message", preview: "prompt" });

const request: RequestView = {
  index: 1,
  id: "request:e1:0",
  entryId: "e1",
  messageIndex: 0,
  turnIndex: 1,
  startedAt: 1_000,
  stopReason: "stop",
};

interface LedgerOptions {
  folds?: { turns?: readonly number[]; calls?: readonly string[] };
  selectedId?: string | null;
  activeTurn?: number | null;
  selectedRequestId?: string | null;
  onSelect?: (recordId: string) => void;
  onSelectRequest?: (requestId: string) => void;
  onToggleFold?: (
    fold: { kind: "turn"; turn: number } | { kind: "calls"; recordId: string },
  ) => void;
  hasMoreEarlier?: boolean;
  loadingEarlier?: boolean;
  onLoadEarlier?: () => void;
  loadingHistory?: boolean;
  onClearSelection?: () => void;
}

const renderLedger = (records: readonly TrajectoryRecord[], options: LedgerOptions = {}) =>
  render(
    <ChatTrajectoryLedger
      records={records}
      selectedId={options.selectedId ?? null}
      onSelect={options.onSelect ?? (() => {})}
      activeTurn={options.activeTurn ?? null}
      selectedRequestId={options.selectedRequestId ?? null}
      onSelectRequest={options.onSelectRequest ?? (() => {})}
      folds={trajectoryFolds(
        records,
        new Set(options.folds?.turns ?? []),
        new Set(options.folds?.calls ?? []),
      )}
      onToggleFold={options.onToggleFold ?? (() => {})}
      {...(options.hasMoreEarlier === undefined ? {} : { hasMoreEarlier: options.hasMoreEarlier })}
      {...(options.loadingEarlier === undefined ? {} : { loadingEarlier: options.loadingEarlier })}
      {...(options.onLoadEarlier === undefined ? {} : { onLoadEarlier: options.onLoadEarlier })}
      {...(options.loadingHistory === undefined ? {} : { loadingHistory: options.loadingHistory })}
      {...(options.onClearSelection === undefined
        ? {}
        : { onClearSelection: options.onClearSelection })}
    />,
  );

const rows = () => document.querySelectorAll("[data-trajectory-record]");
const summaries = () => document.querySelectorAll("[data-trajectory-summary]");
const turnLabels = () =>
  [...document.querySelectorAll("[data-trajectory-turn-label]")].map((node) =>
    node.getAttribute("data-trajectory-turn-label"),
  );
const scroller = () => document.querySelector("[data-trajectory-ledger]") as HTMLElement;

/** jsdom lays nothing out: instance stubs stand in for the scroller's box and offset. */
function stubScroller(box: { scrollTop: number; scrollHeight?: number; clientHeight?: number }) {
  const pane = scroller();
  let scrollTop = box.scrollTop;
  Object.defineProperty(pane, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  Object.defineProperty(pane, "scrollHeight", {
    configurable: true,
    get: () => box.scrollHeight ?? 500,
  });
  Object.defineProperty(pane, "clientHeight", {
    configurable: true,
    get: () => box.clientHeight ?? 200,
  });
  return pane;
}

describe("ChatTrajectoryLedger rows", () => {
  it("derives notice and relay CONTEXT rows without changing their row or Turn-fold seats", () => {
    const entries = [
      {
        id: "notice",
        kind: "pi.user",
        text: "job model body",
        context: {
          form: "notice",
          source: "job",
          producer: "host",
          timestamp: 123,
          sourceFacts: {
            kind: "job" as const,
            jobId: "job-42",
            jobKind: "shell",
            label: "build",
            status: "completed" as const,
          },
        },
      },
      { id: "reply", kind: "pi.assistant", text: "job received" },
      {
        id: "relay",
        kind: "pi.user",
        text: "relay model body",
        context: {
          form: "relay",
          source: "agent",
          producer: "host",
          timestamp: 456,
          sourceFacts: { kind: "agent" as const, senderSessionId: "sender-42" },
        },
      },
    ];
    const records = trajectoryRecords({ entries });
    expect(records).toHaveLength(3);
    const onToggleFold = vi.fn();
    const { rerender } = renderLedger(records, { onToggleFold });
    expect(rows()).toHaveLength(3);
    for (const index of [0, 2]) {
      const row = rows()[index] as HTMLElement;
      // The record kind also drives the existing context tone; do not assert sheet classes.
      expect(row.getAttribute("data-kind")).toBe("context");
      expect(row.querySelector('[data-role-kind="context"]')?.textContent).toBe("CONTEXT");
      expect(row.querySelector('[data-role-kind="user"]')).toBeNull();
    }
    fireEvent.doubleClick(rows()[0] as HTMLElement);
    expect(onToggleFold).toHaveBeenCalledWith({ kind: "turn", turn: 1 });
    const folds = trajectoryFolds(records, new Set([1]), new Set());
    rerender(
      <ChatTrajectoryLedger
        records={records}
        selectedId={null}
        onSelect={() => {}}
        activeTurn={null}
        selectedRequestId={null}
        onSelectRequest={() => {}}
        folds={folds}
        onToggleFold={onToggleFold}
      />,
    );
    expect(rows()).toHaveLength(2);
    expect(summaries()).toHaveLength(1);
    expect(turnLabels()).toEqual(["Turn 1", "Turn 2"]);
  });

  it("draws a null-turn record under the in-row Between turns chip, never a Turn -1 header", () => {
    renderLedger([
      userRecord("u1", 1),
      record("request:live:t1", {
        turn: -1,
        betweenTurns: true,
        preview: "Compacting context…",
      }),
      record("request:failure:t2", {
        turn: -1,
        betweenTurns: true,
        preview: "Compaction failed",
      }),
    ]);

    expect(rows()).toHaveLength(3);
    expect(turnLabels()).toEqual(["Turn 1", "Between turns"]);
    expect(document.querySelector('[data-trajectory-turn-label="Turn -1"]')).toBeNull();
    // Upstream has no section header row: the section is the chip on its first row.
    expect(document.querySelector("[data-trajectory-section]")).toBeNull();
    // The label carries upstream's accessible name and full/compact children.
    const chip = document.querySelector('[data-trajectory-turn-label="Turn 1"]') as HTMLElement;
    expect(chip.getAttribute("aria-label")).toBe("Turn 1");
    expect(chip.textContent).toBe("Turn 1#1");
  });

  it("ends each turn's rail on its last kept row, as upstream does", () => {
    renderLedger([userRecord("u1", 1), record("t1", { turn: 1 }), userRecord("u2", 2)]);

    const ends = [...rows()].map((row) => row.hasAttribute("data-turn-end"));
    expect(ends).toEqual([false, true, true]);
  });

  it("draws the request boundary dot on the row that anchors the host projection", () => {
    const onSelectRequest = vi.fn();
    renderLedger(
      [
        record("m1", {
          kind: "message",
          itemKind: "reply",
          group: "message",
          entryId: "e1",
          preview: "answer",
          requests: [request],
        }),
      ],
      { onSelectRequest },
    );

    const dot = document.querySelector("[data-request-boundary]") as HTMLElement;
    expect(dot.getAttribute("aria-label")).toBe("Request #1");
    expect(dot.getAttribute("data-label")).toBe("Request #1");
    expect(dot.getAttribute("data-request-status")).toBe("complete");
    fireEvent.click(dot);
    expect(onSelectRequest).toHaveBeenCalledWith("request:e1:0");
  });

  it("marks every visible row in the selected turn with its active turn rail", () => {
    render(
      <ChatTrajectoryLedger
        records={[userRecord("u1", 1), record("a1", { turn: 1 }), userRecord("u2", 2)]}
        selectedId="a1"
        onSelect={() => {}}
        activeTurn={1}
        selectedRequestId={null}
        onSelectRequest={() => {}}
        folds={trajectoryFolds([], new Set(), new Set())}
        onToggleFold={() => {}}
      />,
    );

    const activeRows = document.querySelectorAll("[data-active-turn]");
    expect(activeRows).toHaveLength(2);
    expect(document.querySelectorAll("[data-trajectory-turn-rail]")).toHaveLength(2);
    // The turn chip states upstream's active treatment; the next turn's chip does not.
    expect(
      document
        .querySelector('[data-trajectory-turn-label="Turn 1"]')
        ?.getAttribute("data-turn-label-active"),
    ).toBe("true");
    expect(
      document
        .querySelector('[data-trajectory-turn-label="Turn 2"]')
        ?.hasAttribute("data-turn-label-active"),
    ).toBe(false);
    expect(document.querySelector('[data-selected="true"]')).not.toBeNull();
  });

  it("exposes a selected request boundary as pressed state", () => {
    const { container } = render(
      <ChatTrajectoryLedger
        records={[
          record("a1", {
            kind: "message",
            itemKind: "reply",
            group: "message",
            entryId: "e1",
            preview: "answer",
            requests: [request],
          }),
        ]}
        selectedId={null}
        onSelect={() => {}}
        activeTurn={1}
        selectedRequestId={request.id}
        onSelectRequest={() => {}}
        folds={trajectoryFolds([], new Set(), new Set())}
        onToggleFold={() => {}}
      />,
    );

    expect(container.querySelector("[data-request-boundary]")?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(container.querySelector("[data-active-turn]")).not.toBeNull();
  });

  it("draws no boundary when the view carries no request projection", () => {
    renderLedger([record("m1", { kind: "message", itemKind: "reply", group: "message" })]);

    expect(document.querySelector("[data-request-boundary]")).toBeNull();
  });

  it("labels a row with upstream's row aria, `no content` included", () => {
    renderLedger([
      record("m1", {
        kind: "message",
        itemKind: "reply",
        group: "message",
        entryId: "e1",
        preview: "answer",
        requests: [request],
      }),
      record("e1", { kind: "unknown", itemKind: "a-kind-from-a-later-release", preview: "" }),
      record("e2", {
        kind: "error",
        itemKind: "error: provider refused",
        preview: "provider refused",
      }),
    ]);

    expect(rows()[0]?.getAttribute("aria-label")).toBe("Request 1, ASSISTANT, answer");
    expect(rows()[1]?.getAttribute("aria-label")).toBe("UNKNOWN, no content");
    // A terminal failure is its own row kind: the reader is told ERROR, not UNKNOWN.
    expect(rows()[2]?.getAttribute("aria-label")).toBe("ERROR, provider refused");
  });

  it("numbers rows for the table's aria contract", () => {
    renderLedger([userRecord("u1", 1), record("t1", { turn: 1 })]);

    expect(document.querySelector("table")?.getAttribute("aria-rowcount")).toBe("2");
    expect(rows()[0]?.getAttribute("aria-rowindex")).toBe("1");
    expect(rows()[1]?.getAttribute("aria-rowindex")).toBe("2");
  });

  it("states upstream's error and running row states", () => {
    renderLedger([
      record("i1", { kind: "message", itemKind: "reply", preview: "cut off", interrupted: true }),
      record("c1", {
        kind: "compacted",
        itemKind: "compacted",
        preview: "Compacting context…",
        request: { id: "live:1", status: "running", blocking: true, attempt: 1 },
      }),
      record("t1", { kind: "tool", itemKind: "tool", rowState: "error", outputDetail: "boom" }),
    ]);

    expect(rows()[0]?.getAttribute("data-error")).toBe("true");
    expect(rows()[1]?.getAttribute("data-running")).toBe("true");
    expect(rows()[2]?.getAttribute("data-error")).toBe("true");
    // The recorded failure is the row's inline result; the empty call text keeps upstream's
    // `—` fallback in front of it (`RecordListText`).
    expect(rows()[2]?.querySelectorAll("td")[1]?.textContent).toBe("—→boom");
  });

  it("folds a turn to its first row plus upstream's summary row in the content column", () => {
    renderLedger(
      [
        userRecord("u1", 1),
        record("t1", { kind: "tool", itemKind: "tool", turn: 1, step: 2, preview: "shell" }),
        record("m1", { kind: "message", itemKind: "reply", turn: 1, step: 3, preview: "done" }),
        userRecord("u2", 2),
      ],
      { folds: { turns: [1] } },
    );

    expect(rows()).toHaveLength(2);
    expect(summaries()).toHaveLength(1);
    const summary = summaries()[0] as HTMLElement;
    expect(summary.textContent).toBe("…2 steps · 1 tool call");
    expect(summary.getAttribute("aria-label")).toBe(
      "Collapsed turn summary, 2 steps · 1 tool call",
    );
    // Upstream's summary row is a two-column row: the event cell stays empty, so the text
    // starts at the content column, not at the ledger's left edge.
    expect(summary.children).toHaveLength(2);
    expect(summary.children[0]?.textContent).toBe("");
    expect(summary.getAttribute("data-collapsed-summary")).toBe("turn");
  });

  it("keeps the collapse rail continuous through a summary row", () => {
    renderLedger(
      [
        userRecord("u1", 1),
        record("t1", { kind: "tool", itemKind: "tool", turn: 1, step: 2 }),
        userRecord("u2", 2),
      ],
      { folds: { turns: [1] }, activeTurn: 1, selectedId: "u1" },
    );

    const summary = summaries()[0] as HTMLElement;
    expect(summary.querySelector("[data-trajectory-turn-rail]")).not.toBeNull();
    expect(summary.hasAttribute("data-turn-end")).toBe(true);
  });

  it("folds an assistant tool-call run while keeping the message rows", () => {
    renderLedger(
      [
        record("m1", {
          kind: "message",
          itemKind: "reply",
          group: "message",
          entryId: "e1",
          preview: "working",
        }),
        record("t1", {
          kind: "tool",
          itemKind: "tool",
          entryId: "e1",
          step: 2,
          toolName: "shell_run",
          preview: "shell",
        }),
        record("t2", {
          kind: "tool",
          itemKind: "tool",
          entryId: "e1",
          step: 3,
          toolName: "read",
          preview: "read",
        }),
      ],
      { folds: { calls: ["m1"] } },
    );

    expect(rows()).toHaveLength(1);
    expect(summaries()).toHaveLength(1);
    const summary = summaries()[0] as HTMLElement;
    expect(summary.textContent).toBe("…2 tool calls · shell_run, read");
    expect(summary.getAttribute("aria-label")).toBe(
      "Collapsed assistant summary, 2 tool calls · shell_run, read",
    );
  });

  it("folds a codemode call's sub-calls into its run and counts executions", () => {
    // Derived through the real trajectory model: the parent tool row carries pi-durable's
    // result details, and each nested call becomes a subtool record of the same entry.
    const records = trajectoryRecords({
      entries: [
        { id: "u1", kind: "pi.user", text: "run it" },
        {
          id: "e1",
          kind: "pi.assistant",
          text: "working",
          tools: [
            {
              id: "call-code",
              name: "codemode",
              rowState: "ok",
              input: JSON.stringify({ code: "return 1" }),
              output: "1",
              details: {
                calls: [
                  { id: 1, name: "read", args: "{}", status: "ok" },
                  { id: 2, name: "bash", args: "{}", status: "error", error: "exit 1" },
                ],
              },
            },
          ],
        },
      ],
    });
    const anchor = records.find((candidate) => candidate.entryId === "e1");
    if (anchor === undefined) throw new Error("fixture carries no assistant anchor");
    expect(records.filter((candidate) => candidate.kind === "subtool")).toHaveLength(2);

    renderLedger(records, { folds: { calls: [anchor.recordId] } });

    // The user row and the entry's message row stay; the run's parent and sub-calls fold.
    expect(rows()).toHaveLength(2);
    expect(document.querySelector("[data-trajectory-record][data-kind='subtool']")).toBeNull();
    expect(summaries()).toHaveLength(1);
    const summary = summaries()[0] as HTMLElement;
    // Executions, not model round-trips: the parent plus its two sub-calls.
    expect(summary.textContent).toBe("…3 tool calls · codemode, read, bash");
    expect(summary.getAttribute("aria-label")).toBe(
      "Collapsed assistant summary, 3 tool calls · codemode, read, bash",
    );
  });

  it("builds the fold state from the projection alone", () => {
    const built = trajectoryFolds(
      [
        userRecord("u1", 1),
        record("t1", { kind: "tool", itemKind: "tool", turn: 1, step: 2 }),
        userRecord("u2", 2),
      ],
      new Set([1]),
      new Set(),
    );
    // A one-row turn has nothing to fold; the two-row turn is the foldable one.
    expect(built.foldableTurns).toEqual([1]);
    expect(built.allTurnsCollapsed).toBe(true);
  });

  it("keeps upstream's fixed cell copy for empty, tool-call-only and tool-result rows", () => {
    renderLedger([
      record("empty", { kind: "system", itemKind: "system", preview: "" }),
      record("tool-call-only", {
        kind: "message",
        itemKind: "tool-call-only",
        group: "message",
        entryId: "e1",
        preview: "",
        toolCallOnly: true,
      }),
      record("t1", {
        kind: "tool",
        itemKind: "tool",
        rowState: "ok",
        preview: 'shell_run({"command":"ls"})',
        outputDetail: "a\nb",
      }),
      record("t2", {
        kind: "tool",
        itemKind: "tool",
        rowState: "ok",
        preview: "read",
        outputDetail: null,
      }),
      record("t3", {
        kind: "tool",
        itemKind: "tool",
        rowState: "running",
        preview: "grep",
        outputDetail: null,
      }),
    ]);

    const cells = [...rows()].map((row) => row.querySelectorAll("td")[1]?.textContent);
    expect(cells[0]).toBe("—");
    expect(cells[1]).toBe("(tool call only)");
    expect(cells[2]).toBe('shell_run({"command":"ls"})→a b');
    expect(cells[3]).toBe("read→No output");
    // A running call has no recorded result yet, so no arrow is drawn.
    expect(cells[4]).toBe("grep");
    expect(rows()[1]?.getAttribute("aria-label")).toBe("ASSISTANT, (tool call only)");
  });

  it("draws no inline result for a nested call whose result is not recorded", () => {
    // `details.calls` carries no result text, so a settled sub-call states none rather than
    // the `No output` a real tool row uses when the call itself produced nothing.
    renderLedger([
      record("code/c1", {
        kind: "subtool",
        itemKind: "tool",
        rowState: "ok",
        preview: 'read({"path":"a.ts"})',
        outputDetail: null,
      }),
    ]);

    expect(rows()[0]?.querySelectorAll("td")[1]?.textContent).toBe('read({"path":"a.ts"})');
  });

  it("toggles its own fold on a row double-click", () => {
    const onToggleFold = vi.fn();
    renderLedger(
      [userRecord("u1", 1), record("t1", { kind: "tool", itemKind: "tool", turn: 1, step: 2 })],
      { onToggleFold },
    );

    fireEvent.doubleClick(rows()[0] as HTMLElement);
    expect(onToggleFold).toHaveBeenCalledWith({ kind: "turn", turn: 1 });
    fireEvent.doubleClick(rows()[1] as HTMLElement);
    expect(onToggleFold).toHaveBeenCalledTimes(1);
  });

  it("clears the view's selection when the ledger's blank space is clicked", () => {
    const onClearSelection = vi.fn();
    renderLedger([userRecord("u1", 1)], { onClearSelection });

    fireEvent.click(rows()[0] as HTMLElement);
    expect(onClearSelection).not.toHaveBeenCalled();
    fireEvent.click(scroller());
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });
});

describe("ChatTrajectoryLedger virtualization", () => {
  it("mounts a bounded window of a long ledger with spacer rows", () => {
    const long: TrajectoryRecord[] = Array.from({ length: 300 }, (_, index) =>
      userRecord(`u${String(index)}`, 1),
    );
    renderLedger(long);

    expect(rows().length).toBeGreaterThan(0);
    expect(rows().length).toBeLessThan(100);
    expect(document.querySelector("table")?.getAttribute("aria-rowcount")).toBe("300");
    expect(document.querySelector('[data-virtual-spacer="bottom"]')).not.toBeNull();
    expect(
      document.querySelector("tbody tr[data-virtual-position]")?.getAttribute("aria-rowindex"),
    ).not.toBeNull();
  });

  it("follows appended rows only while the reader is already at the bottom", () => {
    const first = [userRecord("u1", 1), record("m1", { kind: "message", itemKind: "reply" })];
    const { rerender } = renderLedger(first);
    const pane = stubScroller({ scrollTop: 100, scrollHeight: 200, clientHeight: 100 });
    fireEvent.scroll(pane);

    const next = [...first, userRecord("u2", 2)];
    const renderNext = (records: readonly TrajectoryRecord[], bottom: number) => {
      Object.defineProperty(pane, "scrollHeight", {
        configurable: true,
        get: () => bottom,
      });
      rerender(
        <ChatTrajectoryLedger
          records={records}
          selectedId={null}
          onSelect={() => {}}
          activeTurn={null}
          selectedRequestId={null}
          onSelectRequest={() => {}}
          folds={trajectoryFolds(records, new Set(), new Set())}
          onToggleFold={() => {}}
        />,
      );
    };

    renderNext(next, 260);
    expect(pane.scrollTop).toBe(260);

    pane.scrollTop = 20;
    fireEvent.scroll(pane);
    renderNext([...next, record("t9", { turn: 2 })], 320);
    expect(pane.scrollTop).toBe(20);
  });
});

describe("ChatTrajectoryLedger selection scroll", () => {
  const ledgerElement = (records: readonly TrajectoryRecord[], selectedId: string | null) => (
    <ChatTrajectoryLedger
      records={records}
      selectedId={selectedId}
      onSelect={() => {}}
      activeTurn={null}
      selectedRequestId={null}
      onSelectRequest={() => {}}
      folds={trajectoryFolds(records, new Set(), new Set())}
      onToggleFold={() => {}}
    />
  );

  const manyRecords = (count: number) =>
    Array.from({ length: count }, (_, index) => userRecord(`u${String(index)}`, 1));

  it("scrolls a selection outside the viewport into view, once", () => {
    const records = manyRecords(30);
    const { rerender } = render(ledgerElement(records, null));
    const pane = stubScroller({ scrollTop: 0, scrollHeight: 900, clientHeight: 100 });
    fireEvent.scroll(pane);

    // Row 29 spans 870-900 below a 100px viewport: upstream scrolls the minimum needed.
    rerender(ledgerElement(records, "u29"));
    expect(pane.scrollTop).toBe(800);

    // An unrelated re-render keeps the reader where the last scroll left them.
    pane.scrollTop = 400;
    rerender(ledgerElement(records, "u29"));
    expect(pane.scrollTop).toBe(400);
  });

  it("scrolls up when the selected row is above the viewport", () => {
    const records = manyRecords(30);
    const { rerender } = render(ledgerElement(records, null));
    const pane = stubScroller({ scrollTop: 800, scrollHeight: 900, clientHeight: 100 });
    fireEvent.scroll(pane);

    rerender(ledgerElement(records, "u0"));
    expect(pane.scrollTop).toBe(0);
  });

  it("leaves the scroll alone when the selected row is already visible", () => {
    const records = manyRecords(20);
    const { rerender } = render(ledgerElement(records, null));
    const pane = stubScroller({ scrollTop: 300, scrollHeight: 900, clientHeight: 200 });
    fireEvent.scroll(pane);

    // Row 10 spans 300-330, fully inside the 300-500 viewport.
    rerender(ledgerElement(records, "u10"));
    expect(pane.scrollTop).toBe(300);
  });

  it("asks the virtualizer to scroll an off-screen selected row into view", () => {
    const records = manyRecords(300);
    const { rerender } = render(ledgerElement(records, null));
    const pane = stubScroller({ scrollTop: 0, scrollHeight: 9_000, clientHeight: 600 });
    fireEvent.scroll(pane);
    const scrollTo = vi.fn();
    Object.defineProperty(pane, "scrollTo", { configurable: true, value: scrollTo });

    rerender(ledgerElement(records, "u299"));
    expect(scrollTo).toHaveBeenCalled();
  });
});

describe("ChatTrajectoryLedger earlier history", () => {
  it("draws upstream's load-earlier row above the table and offsets its aria rows", () => {
    renderLedger([userRecord("u1", 1), record("t1", { turn: 1 })], { hasMoreEarlier: true });

    const historyRow = document.querySelector("[data-history-load]") as HTMLElement;
    expect(historyRow).not.toBeNull();
    expect(historyRow.getAttribute("aria-rowindex")).toBe("1");
    const button = historyRow.querySelector("button") as HTMLElement;
    expect(button.getAttribute("aria-label")).toBe("Load earlier history");
    expect(button.textContent).toBe("Load earlier history");
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(document.querySelector("table")?.getAttribute("aria-rowcount")).toBe("3");
    expect(rows()[0]?.getAttribute("aria-rowindex")).toBe("2");
  });

  it("loads one earlier page and keeps upstream's busy label while it is in flight", () => {
    const onLoadEarlier = vi.fn();
    const records = [userRecord("u1", 1)];
    const { rerender } = renderLedger(records, {
      hasMoreEarlier: true,
      onLoadEarlier,
    });

    const button = () => document.querySelector("[data-history-load] button") as HTMLElement;
    expect(button().hasAttribute("disabled")).toBe(false);
    fireEvent.click(button());
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);

    rerender(
      <ChatTrajectoryLedger
        records={records}
        selectedId={null}
        onSelect={() => {}}
        activeTurn={null}
        selectedRequestId={null}
        onSelectRequest={() => {}}
        folds={trajectoryFolds(records, new Set(), new Set())}
        onToggleFold={() => {}}
        hasMoreEarlier
        loadingEarlier
        onLoadEarlier={onLoadEarlier}
      />,
    );
    expect(button().getAttribute("aria-label")).toBe("Loading earlier history…");
    // Upstream keeps the visible label aria-hidden and a live region for screen readers.
    expect(button().querySelector('span[aria-hidden="true"]')?.textContent).toBe(
      "Loading earlier history…",
    );
    expect(button().hasAttribute("disabled")).toBe(true);
    expect(document.querySelector("[data-history-load] [role='status']")?.textContent).toBe(
      "Loading earlier history…",
    );
  });

  it("asks for the next older page when the reader scrolls near the top", () => {
    const onLoadEarlier = vi.fn();
    renderLedger([userRecord("u1", 1)], { hasMoreEarlier: true, onLoadEarlier });
    const pane = stubScroller({ scrollTop: 200 });

    // Away from the top first: this arms scroll-up paging.
    fireEvent.scroll(pane);
    expect(onLoadEarlier).not.toHaveBeenCalled();

    pane.scrollTop = 0;
    fireEvent.scroll(pane);
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
    // One request is in flight: further scroll events must not duplicate it.
    fireEvent.scroll(pane);
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);
  });

  it("does not page from the initial at-top scroll before the tail is reached", () => {
    const onLoadEarlier = vi.fn();
    renderLedger([userRecord("u1", 1)], { hasMoreEarlier: true, onLoadEarlier });
    const pane = stubScroller({ scrollTop: 0 });

    fireEvent.scroll(pane);
    expect(onLoadEarlier).not.toHaveBeenCalled();
  });

  it("does not auto-load while the reader is away from the top", () => {
    const onLoadEarlier = vi.fn();
    renderLedger([userRecord("u1", 1)], { hasMoreEarlier: true, onLoadEarlier });
    const pane = stubScroller({ scrollTop: 200 });

    fireEvent.scroll(pane);
    expect(onLoadEarlier).not.toHaveBeenCalled();
  });

  it("keeps the reader's place when an earlier page is prepended", () => {
    const onLoadEarlier = vi.fn();
    const original = [userRecord("u1", 1), record("t1", { turn: 1 }), record("t2", { turn: 1 })];
    const { rerender } = renderLedger(original, { hasMoreEarlier: true, onLoadEarlier });
    const pane = stubScroller({ scrollTop: 60 });

    fireEvent.click(document.querySelector("[data-history-load] button") as HTMLElement);
    expect(onLoadEarlier).toHaveBeenCalledTimes(1);

    const prepended: TrajectoryRecord[] = [userRecord("p0", 0), userRecord("p1", 0), ...original];
    rerender(
      <ChatTrajectoryLedger
        records={prepended}
        selectedId={null}
        onSelect={() => {}}
        activeTurn={null}
        selectedRequestId={null}
        onSelectRequest={() => {}}
        folds={trajectoryFolds(prepended, new Set(), new Set())}
        onToggleFold={() => {}}
        hasMoreEarlier
        onLoadEarlier={onLoadEarlier}
      />,
    );

    // The reading row moved past the two prepended rows; the 30px load-earlier row and
    // the reader's offset inside the row are preserved.
    expect(pane.scrollTop).toBe(30 + 3 * 30);
  });

  it("keeps the reader's place when another surface prepends a page", async () => {
    const original = [userRecord("u1", 1), record("t1", { turn: 1 }), record("t2", { turn: 1 })];
    const renderFor = (records: readonly TrajectoryRecord[]) => (
      <ChatTrajectoryLedger
        records={records}
        selectedId={null}
        onSelect={() => {}}
        activeTurn={null}
        selectedRequestId={null}
        onSelectRequest={() => {}}
        folds={trajectoryFolds(records, new Set(), new Set())}
        onToggleFold={() => {}}
        hasMoreEarlier
      />
    );
    const { rerender } = render(renderFor(original));
    await waitFor(() => {
      expect(document.querySelector("table")?.getAttribute("data-scroll-ready")).toBe("true");
    });
    const pane = stubScroller({ scrollTop: 60, scrollHeight: 300, clientHeight: 100 });
    fireEvent.scroll(pane);
    // Settle a commit at this offset so the ledger records the reading row; no click from
    // this pane follows, which is the canvas-control case.
    rerender(renderFor(original));

    const prepended = [userRecord("p0", 0), userRecord("p1", 0), ...original];
    rerender(renderFor(prepended));

    expect(pane.scrollTop).toBe(120);
  });

  it("shows upstream's loading status until the initial scroll position is settled", async () => {
    const records = [userRecord("u1", 1)];
    const { rerender } = renderLedger(records, { loadingHistory: true });

    expect(document.querySelector("[role='status']")?.textContent).toBe("Loading trajectory…");
    expect(document.querySelector("table")?.hasAttribute("data-scroll-ready")).toBe(false);

    rerender(
      <ChatTrajectoryLedger
        records={records}
        selectedId={null}
        onSelect={() => {}}
        activeTurn={null}
        selectedRequestId={null}
        onSelectRequest={() => {}}
        folds={trajectoryFolds(records, new Set(), new Set())}
        onToggleFold={() => {}}
      />,
    );
    expect(document.querySelector("[role='status']")).toBeNull();
    // The virtualized ledger lands on the tail on the next frame, so the table stays
    // hidden until that write has happened.
    await waitFor(() => {
      expect(document.querySelector("table")?.getAttribute("data-scroll-ready")).toBe("true");
    });
  });
});
